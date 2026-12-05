// swift-tools-version:5.5
import PackageDescription

let package = Package(
    name: "tauri-plugin-kybernetics",
    platforms: [
        .macOS(.v10_13),
        .iOS(.v15),
    ],
    products: [
        .library(
            name: "tauri-plugin-kybernetics",
            type: .static,
            targets: ["tauri-plugin-kybernetics"]),
    ],
    dependencies: [
        .package(name: "Tauri", path: "../.tauri/tauri-api")
    ],
    targets: [
        .target(
            name: "tauri-plugin-kybernetics",
            dependencies: [
                .byName(name: "Tauri")
            ],
            path: "Sources")
    ]
)
