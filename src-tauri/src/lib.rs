mod discovery;
mod files;
mod http;

use serde::Serialize;
use tauri_plugin_log::{Target, TargetKind};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PlatformInfo {
    os: &'static str,
    arch: &'static str,
    app_version: String,
    /// Where the native log file is written, so the app can say where to find it.
    log_dir: Option<String>,
}

#[tauri::command]
fn platform_info(app: tauri::AppHandle) -> PlatformInfo {
    use tauri::Manager;
    PlatformInfo {
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        app_version: app.package_info().version.to_string(),
        log_dir: app.path().app_log_dir().ok().map(|dir| dir.display().to_string()),
    }
}

/// Lines from the page's own app log, so they also reach the native log
/// (stdout, the log file, and `adb logcat` on Android).
#[tauri::command]
fn log_line(level: String, text: String) {
    match level.as_str() {
        "error" => log::error!(target: "app", "{text}"),
        "warn" => log::warn!(target: "app", "{text}"),
        _ => log::info!(target: "app", "{text}"),
    }
}

/// The opt-in smoke test's plan (src/native/autotest.ts): `--autotest '<json>'` on the command line
/// (`xcrun simctl launch booted io.github.kybernetics --autotest '{…}'` on the iPhone Simulator),
/// or the ESPER_AUTOTEST environment variable. Android passes it as an intent extra instead.
#[tauri::command]
fn autotest_plan() -> Option<String> {
    let mut args = std::env::args().skip_while(|arg| arg != "--autotest").skip(1);
    args.next()
        .or_else(|| std::env::var("ESPER_AUTOTEST").ok())
        .filter(|plan| !plan.trim().is_empty())
}

/// Lets the smoke test close the app when it is done.
#[tauri::command]
fn exit_app(app: tauri::AppHandle) {
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // The iOS app's own Swift plugin: Bonjour (NWBrowser), the clipboard, the share sheet, Settings.
    // Only the iOS repo depends on it; elsewhere this line isn't compiled.
    #[cfg(target_os = "ios")]
    let builder = builder.plugin(tauri_plugin_kybernetics::init());
    builder
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Info)
                // mdns-sd is chatty about every packet it can't parse.
                .level_for("mdns_sd", log::LevelFilter::Warn)
                .targets([
                    Target::new(TargetKind::Stdout),
                    Target::new(TargetKind::LogDir { file_name: Some("kybernetics".into()) }),
                ])
                .build(),
        )
        .manage(discovery::Discovery::default())
        .invoke_handler(tauri::generate_handler![
            http::screen_request,
            discovery::discovery_start,
            discovery::discovery_stop,
            files::save_text,
            files::copy_text,
            files::reveal_path,
            files::open_wifi_settings,
            platform_info,
            log_line,
            autotest_plan,
            exit_app,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Kybernetics");
}
