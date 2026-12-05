// The commands the page calls; Swift answers them (ios/Sources/KyberneticsPlugin.swift).
const COMMANDS: &[&str] = &["browse_start", "browse_stop", "copy_text", "share_text", "open_settings"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).ios_path("ios").build();
}
