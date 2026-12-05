//! Small desktop helpers: saving a log to Downloads, copying text, opening
//! Wi-Fi settings. On Android the page uses the app's own Android bridge
//! (MainActivity.kt) for these instead.

use std::path::PathBuf;

use tauri::{AppHandle, Manager};

/// A file name that is safe to write: letters, digits, dots, dashes.
fn safe_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '-' })
        .collect();
    if cleaned.trim_matches('.').is_empty() { "esper-log.txt".into() } else { cleaned }
}

/// Saves `text` to the Downloads folder and returns where it went.
#[tauri::command]
pub fn save_text(app: AppHandle, name: String, text: String) -> Result<String, String> {
    // iOS: the app's own Documents folder, which the Files app shows (UIFileSharingEnabled).
    #[cfg(target_os = "ios")]
    let dir: PathBuf = app.path().document_dir().map_err(|e| format!("no Documents folder: {e}"))?;
    #[cfg(not(target_os = "ios"))]
    let dir: PathBuf = app.path().download_dir().map_err(|e| format!("no Downloads folder: {e}"))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("can't open {}: {e}", dir.display()))?;
    let name = safe_name(&name);
    let mut path = dir.join(&name);
    let (stem, extension) = match name.rsplit_once('.') {
        Some((stem, extension)) => (stem.to_string(), format!(".{extension}")),
        None => (name.clone(), String::new()),
    };
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("{stem}-{n}{extension}"));
        n += 1;
    }
    std::fs::write(&path, text).map_err(|e| format!("couldn't write {}: {e}", path.display()))?;
    log::info!(target: "app", "saved {}", path.display());
    Ok(path.display().to_string())
}

#[cfg(target_os = "macos")]
fn run(program: &str, args: &[&str], input: Option<&str>) -> Result<(), String> {
    use std::io::Write;
    use std::process::{Command, Stdio};
    let mut child = Command::new(program)
        .args(args)
        .stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
        .spawn()
        .map_err(|e| format!("{program}: {e}"))?;
    if let (Some(text), Some(mut stdin)) = (input, child.stdin.take()) {
        stdin.write_all(text.as_bytes()).map_err(|e| format!("{program}: {e}"))?;
    }
    let status = child.wait().map_err(|e| format!("{program}: {e}"))?;
    if status.success() { Ok(()) } else { Err(format!("{program} exited with {status}")) }
}

/// Copies text to the clipboard.
#[tauri::command]
pub fn copy_text(text: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return run("/usr/bin/pbcopy", &[], Some(&text));
    #[cfg(not(target_os = "macos"))]
    {
        let _ = text;
        Err("copying is done by the Android bridge on this platform".into())
    }
}

/// Shows a saved file in Finder.
#[tauri::command]
pub fn reveal_path(path: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return run("/usr/bin/open", &["-R", &path], None);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = path;
        Err("not on this platform".into())
    }
}

/// Opens the system's Wi-Fi settings, to join the screen's ESPER-XXXXXX hotspot.
#[tauri::command]
pub fn open_wifi_settings() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return run("/usr/bin/open", &["x-apple.systempreferences:com.apple.wifi-settings-extension"], None)
        .or_else(|_| run("/usr/bin/open", &["/System/Library/PreferencePanes/Network.prefPane"], None));
    #[cfg(not(target_os = "macos"))]
    Err("opening Wi-Fi settings is done by the Android bridge on this platform".into())
}
