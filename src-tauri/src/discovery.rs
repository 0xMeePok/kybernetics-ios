//! Finding screens with Bonjour/mDNS, in plain Rust (mdns-sd), the same way on
//! macOS and Android.
//!
//! The ESPER player advertises `_http._tcp` as "ESPER screen" on host
//! `esper-xxxxxx.local` (firmware/main/network.c). There is no `_esper._tcp`
//! yet, so every `_http._tcp` service is resolved and the page keeps the ones
//! whose host starts with `esper-`, then checks each with GET /info.

//! On iOS, raw multicast needs an entitlement Apple must approve, so there Bonjour goes through
//! the iOS app's Swift plugin (NWBrowser) instead, and this module only keeps the stubs.

use tauri::{AppHandle, State};

#[cfg(not(target_os = "ios"))]
pub use mdns::Discovery;

#[cfg(not(target_os = "ios"))]
mod mdns {
    use std::collections::HashMap;
    use std::net::IpAddr;
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    use mdns_sd::{instance_name_unescaped, DaemonEvent, HostnameResolutionEvent, ServiceDaemon, ServiceEvent};
    use serde::Serialize;
    use tauri::{AppHandle, Emitter, State};

    const SERVICE: &str = "_http._tcp.local.";
    const EVENT: &str = "discovery";

    #[derive(Clone, Default)]
    pub struct Discovery {
        inner: Arc<Mutex<Inner>>,
    }

    #[derive(Default)]
    struct Inner {
        daemon: Option<ServiceDaemon>,
        browsing: bool,
        /// "esper-49f5c0.local" → its addresses, from resolved services and lookups.
        hosts: HashMap<String, Vec<IpAddr>>,
    }

    /// What the page is told, one event at a time. Every event also goes to the app log.
    #[derive(Serialize, Clone, Debug)]
    #[serde(tag = "kind", rename_all = "camelCase")]
    pub enum DiscoveryEvent {
        Started { detail: String },
        Query { detail: String },
        Found { name: String },
        Resolved {
            name: String,
            fullname: String,
            host: String,
            port: u16,
            addresses: Vec<String>,
            txt: Vec<(String, String)>,
            esper: bool,
        },
        Removed { name: String },
        Stopped { detail: String },
        Problem { detail: String },
        Network { detail: String },
    }

    fn is_esper_host(host: &str) -> bool {
        host.to_ascii_lowercase().starts_with("esper-")
    }

    fn send(app: &AppHandle, event: DiscoveryEvent) {
        match &event {
            DiscoveryEvent::Problem { detail } => log::warn!(target: "discovery", "{detail}"),
            other => log::info!(target: "discovery", "{other:?}"),
        }
        let _ = app.emit(EVENT, event);
    }

    impl Discovery {
        /// The running mDNS daemon, started (with a watcher for its errors) if need be.
        fn daemon(&self, app: Option<&AppHandle>) -> Result<ServiceDaemon, String> {
            let mut inner = self.inner.lock().unwrap();
            if let Some(daemon) = &inner.daemon {
                return Ok(daemon.clone());
            }
            let daemon = ServiceDaemon::new().map_err(|e| format!("mDNS couldn't start: {e}"))?;
            if let (Some(app), Ok(monitor)) = (app, daemon.monitor()) {
                let app = app.clone();
                std::thread::spawn(move || {
                    for event in monitor.iter() {
                        match event {
                            DaemonEvent::Error(error) => send(&app, DiscoveryEvent::Problem { detail: format!("mDNS: {error}") }),
                            DaemonEvent::IpAdd(ip) => send(&app, DiscoveryEvent::Network { detail: format!("this device now has address {ip}") }),
                            DaemonEvent::IpDel(ip) => send(&app, DiscoveryEvent::Network { detail: format!("this device lost address {ip}") }),
                            _ => {}
                        }
                    }
                });
            }
            inner.daemon = Some(daemon.clone());
            Ok(daemon)
        }

        /// An address discovery already found for a `.local` host.
        pub fn known_address(&self, host: &str) -> Option<IpAddr> {
            let key = host.trim_end_matches('.').to_ascii_lowercase();
            let inner = self.inner.lock().unwrap();
            inner.hosts.get(&key).and_then(|ips| ips.iter().find(|ip| ip.is_ipv4()).or(ips.first()).copied())
        }

        fn remember(&self, host: &str, ips: Vec<IpAddr>) {
            if ips.is_empty() {
                return;
            }
            let key = host.trim_end_matches('.').to_ascii_lowercase();
            self.inner.lock().unwrap().hosts.insert(key, ips);
        }

        /// Asks the network for a `.local` name's address over mDNS. Blocks for up to `timeout`.
        pub fn resolve_hostname(&self, host: &str, timeout: Duration) -> Option<IpAddr> {
            let daemon = self.daemon(None).ok()?;
            let name = format!("{}.", host.trim_end_matches('.'));
            let events = daemon.resolve_hostname(&name, Some(timeout.as_millis() as u64)).ok()?;
            let deadline = Instant::now() + timeout + Duration::from_millis(250);
            while let Ok(event) = events.recv_deadline(deadline) {
                match event {
                    HostnameResolutionEvent::AddressesFound(_, found) => {
                        let ips: Vec<IpAddr> = found.iter().map(|ip| ip.to_ip_addr()).collect();
                        if let Some(ip) = ips.iter().find(|ip| ip.is_ipv4()).copied() {
                            log::info!(target: "discovery", "{host} is at {ip} (mDNS lookup)");
                            self.remember(host, ips);
                            let _ = daemon.stop_resolve_hostname(&name);
                            return Some(ip);
                        }
                    }
                    HostnameResolutionEvent::SearchTimeout(_) | HostnameResolutionEvent::SearchStopped(_) => break,
                    _ => {}
                }
            }
            log::warn!(target: "discovery", "no mDNS answer for {host}");
            None
        }
    }

    /// Starts browsing `_http._tcp`. Events arrive as "discovery" events.
    pub fn start(app: AppHandle, discovery: State<'_, Discovery>) -> Result<(), String> {
        let daemon = discovery.daemon(Some(&app))?;
        {
            let mut inner = discovery.inner.lock().unwrap();
            if inner.browsing {
                return Ok(());
            }
            inner.browsing = true;
        }
        let events = match daemon.browse(SERVICE) {
            Ok(events) => events,
            Err(error) => {
                discovery.inner.lock().unwrap().browsing = false;
                return Err(format!("mDNS browse failed: {error}"));
            }
        };
        send(&app, DiscoveryEvent::Started { detail: format!("browsing {SERVICE} for screens named esper-…") });
        let state = discovery.inner.clone();
        let cache = (*discovery).clone();
        std::thread::spawn(move || {
            let mut asked = false;
            for event in events.iter() {
                match event {
                    // Queries repeat every few seconds, then less often; the first says where they go.
                    ServiceEvent::SearchStarted(detail) if !asked => {
                        asked = true;
                        send(&app, DiscoveryEvent::Query { detail: format!("asked for {detail}") })
                    }
                    ServiceEvent::SearchStarted(detail) => log::debug!(target: "discovery", "asked again: {detail}"),
                    ServiceEvent::ServiceFound(_, fullname) => {
                        send(&app, DiscoveryEvent::Found { name: instance_name_unescaped(&fullname) })
                    }
                    ServiceEvent::ServiceResolved(service) => {
                        let host = service.host.trim_end_matches('.').to_string();
                        let mut ips: Vec<IpAddr> = service.addresses.iter().map(|ip| ip.to_ip_addr()).collect();
                        ips.sort_by_key(|ip| !ip.is_ipv4()); // IPv4 first
                        let esper = is_esper_host(&host);
                        if esper {
                            cache.remember(&host, ips.clone());
                        }
                        send(
                            &app,
                            DiscoveryEvent::Resolved {
                                name: instance_name_unescaped(&service.fullname),
                                fullname: service.fullname.clone(),
                                host,
                                port: service.port,
                                addresses: ips.iter().map(|ip| ip.to_string()).collect(),
                                txt: service.txt_properties.iter().map(|p| (p.key().to_string(), p.val_str().to_string())).collect(),
                                esper,
                            },
                        );
                    }
                    ServiceEvent::ServiceRemoved(_, fullname) => {
                        send(&app, DiscoveryEvent::Removed { name: instance_name_unescaped(&fullname) })
                    }
                    ServiceEvent::SearchStopped(_) => break,
                    _ => {}
                }
            }
            state.lock().unwrap().browsing = false;
            send(&app, DiscoveryEvent::Stopped { detail: "stopped looking".into() });
        });
        Ok(())
    }

    /// Stops browsing and closes the mDNS sockets (so Android can drop its multicast lock).
    pub fn stop(discovery: State<'_, Discovery>) -> Result<(), String> {
        let daemon = discovery.inner.lock().unwrap().daemon.take();
        if let Some(daemon) = daemon {
            let _ = daemon.stop_browse(SERVICE);
            let _ = daemon.shutdown();
        }
        Ok(())
    }
}

/// Starts browsing `_http._tcp`. Events arrive as "discovery" events.
#[tauri::command]
pub fn discovery_start(app: AppHandle, discovery: State<'_, Discovery>) -> Result<(), String> {
    #[cfg(not(target_os = "ios"))]
    return mdns::start(app, discovery);
    #[cfg(target_os = "ios")]
    {
        let _ = (app, discovery);
        Err("on iOS, Bonjour goes through the app's Swift plugin".into())
    }
}

/// Stops browsing and closes the mDNS sockets (so Android can drop its multicast lock).
#[tauri::command]
pub fn discovery_stop(discovery: State<'_, Discovery>) -> Result<(), String> {
    #[cfg(not(target_os = "ios"))]
    return mdns::stop(discovery);
    #[cfg(target_os = "ios")]
    {
        let _ = discovery;
        Ok(())
    }
}

/// iOS: no mDNS here. `.local` names are left to the system's resolver (mDNSResponder).
#[cfg(target_os = "ios")]
#[derive(Clone, Default)]
pub struct Discovery;

#[cfg(target_os = "ios")]
impl Discovery {
    pub fn known_address(&self, _host: &str) -> Option<std::net::IpAddr> {
        None
    }

    pub fn resolve_hostname(&self, _host: &str, _timeout: std::time::Duration) -> Option<std::net::IpAddr> {
        None
    }
}
