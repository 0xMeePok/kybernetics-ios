//! Kybernetics' iOS plugin. Its commands are written in Swift (ios/Sources/KyberneticsPlugin.swift):
//! the page calls them as `plugin:kybernetics|browse_start` and so on, and Tauri hands each one to
//! Swift as browseStart.
//!
//! Bonjour is here, not in the Rust mDNS code the Android app uses, because raw multicast on iOS
//! needs an entitlement Apple must approve; NWBrowser only needs NSBonjourServices in Info.plist.
//! Joining the screen's hotspot stays manual: doing it from the app needs the Hotspot Configuration
//! capability, which takes a paid developer account.

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_kybernetics);

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("kybernetics")
        .setup(|_app, api| {
            #[cfg(target_os = "ios")]
            let _swift = api.register_ios_plugin(init_plugin_kybernetics)?;
            #[cfg(not(target_os = "ios"))]
            let _ = api;
            Ok(())
        })
        .build()
}
