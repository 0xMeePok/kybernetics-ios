import Foundation
import Network
import Tauri
import UIKit
import WebKit

/// Kybernetics' iOS side. The page calls these as `plugin:kybernetics|browse_start` and so on
/// (src/native/discovery.ts and src/native/files.ts); Tauri hands each one here as browseStart.

class BrowseArgs: Decodable {
  /// The Bonjour service type, "_http._tcp" (it must be listed under NSBonjourServices).
  let type: String?
  /// Where the events go: the same shapes the Android app's Rust browser sends.
  let onEvent: Channel
}

class TextArgs: Decodable {
  let text: String
}

class KyberneticsPlugin: Plugin {
  private let queue = DispatchQueue(label: "kybernetics.bonjour")
  private var browser: NWBrowser?
  private var events: Channel?
  /// One connection per service while its address is being looked up, by service name.
  private var lookups: [String: NWConnection] = [:]

  // MARK: Bonjour

  /// Looks for `_http._tcp` services. Each one is reported as "found", then "resolved" with its
  /// IPv4 address once a short connection to it says where it is (NWBrowser itself only gives the
  /// service's name). The page checks each with GET /info.
  @objc public func browseStart(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(BrowseArgs.self)
    let type = args.type ?? "_http._tcp"
    queue.async {
      self.stopBrowsing(say: false)
      self.events = args.onEvent
      let parameters = NWParameters()
      parameters.includePeerToPeer = false
      let browser = NWBrowser(for: .bonjourWithTXTRecord(type: type, domain: "local."), using: parameters)
      browser.stateUpdateHandler = { [weak self] state in self?.browserState(state, type: type) }
      browser.browseResultsChangedHandler = { [weak self] _, changes in self?.changed(changes) }
      self.browser = browser
      browser.start(queue: self.queue)
    }
    invoke.resolve()
  }

  @objc public func browseStop(_ invoke: Invoke) {
    queue.async { self.stopBrowsing(say: true) }
    invoke.resolve()
  }

  private func send(_ event: JsonObject) {
    events?.send(event)
  }

  private func stopBrowsing(say: Bool) {
    for connection in lookups.values { connection.cancel() }
    lookups.removeAll()
    guard let browser = browser else { return }
    browser.stateUpdateHandler = nil
    browser.browseResultsChangedHandler = nil
    browser.cancel()
    self.browser = nil
    if say { send(["kind": "stopped", "detail": "stopped looking for screens"]) }
  }

  private func browserState(_ state: NWBrowser.State, type: String) {
    switch state {
    case .ready:
      send(["kind": "started", "detail": "looking for \(type) services with Bonjour (NWBrowser)"])
    case .waiting(let error):
      send(["kind": "problem", "detail": "\(localNetworkHint(error)) (\(error))"])
    case .failed(let error):
      send(["kind": "problem", "detail": "Bonjour stopped: \(localNetworkHint(error)) (\(error))"])
      stopBrowsing(say: true)
    case .cancelled:
      break
    default:
      break
    }
  }

  /// iOS asks once whether the app may use the local network; after a "Don't Allow" Bonjour waits
  /// for ever with a "policy denied" error.
  private func localNetworkHint(_ error: NWError) -> String {
    if case .dns(let code) = error, code == -65570 {
      return "iOS isn't letting Kybernetics look on your Wi-Fi. Turn on Local Network for Kybernetics in Settings → Privacy & Security → Local Network, then search again"
    }
    return "can't look for screens on this network yet: check that Wi-Fi is on and Local Network is allowed for Kybernetics in Settings → Privacy & Security"
  }

  private func changed(_ changes: Set<NWBrowser.Result.Change>) {
    for change in changes {
      switch change {
      case .added(let result):
        found(result)
      case .changed(old: _, new: let result, flags: _):
        found(result)
      case .removed(let result):
        guard case .service(let name, _, _, _) = result.endpoint else { continue }
        lookups.removeValue(forKey: name)?.cancel()
        send(["kind": "removed", "name": name])
      default:
        break
      }
    }
  }

  private func found(_ result: NWBrowser.Result) {
    guard case .service(let name, let type, let domain, _) = result.endpoint else { return }
    send(["kind": "found", "name": name])
    var txt: [[String]] = []
    if case .bonjour(let record) = result.metadata {
      txt = record.dictionary.map { [$0.key, $0.value] }.sorted { $0[0] < $1[0] }
    }
    let fullname = "\(name).\(type).\(domain)"
    lookUp(result.endpoint, name: name, fullname: fullname, txt: txt, ipv4Only: true)
  }

  /// Opens a TCP connection to the service just to learn its address, then closes it. IPv4 first:
  /// the screens answer on it, and the page builds http://address/ links from it.
  private func lookUp(_ endpoint: NWEndpoint, name: String, fullname: String, txt: [[String]], ipv4Only: Bool) {
    lookups.removeValue(forKey: name)?.cancel()
    let parameters = NWParameters.tcp
    parameters.includePeerToPeer = false
    if ipv4Only, let ip = parameters.defaultProtocolStack.internetProtocol as? NWProtocolIP.Options {
      ip.version = .v4
    }
    let connection = NWConnection(to: endpoint, using: parameters)
    lookups[name] = connection
    var settled = false
    let settle = { [weak self, weak connection] (address: String?, port: Int?, why: String?) in
      guard let self = self, !settled else { return }
      settled = true
      connection?.stateUpdateHandler = nil
      connection?.cancel()
      if let current = connection, self.lookups[name] === current { self.lookups.removeValue(forKey: name) }
      if let address = address, let port = port {
        self.send([
          "kind": "resolved", "name": name, "fullname": fullname, "host": "", "port": port,
          "addresses": [address], "txt": txt, "esper": self.isScreen(name: name, txt: txt),
        ])
      } else if ipv4Only {
        self.lookUp(endpoint, name: name, fullname: fullname, txt: txt, ipv4Only: false)
      } else {
        self.send(["kind": "network", "detail": "couldn't reach “\(name)” to learn its address: \(why ?? "no answer")"])
      }
    }
    connection.stateUpdateHandler = { [weak connection] state in
      switch state {
      case .ready:
        if case .hostPort(let host, let port)? = connection?.currentPath?.remoteEndpoint,
          let address = KyberneticsPlugin.format(host)
        {
          settle(address, Int(port.rawValue), nil)
        } else {
          settle(nil, nil, "no address on the connection")
        }
      case .waiting(let error), .failed(let error):
        settle(nil, nil, "\(error)")
      default:
        break
      }
    }
    connection.start(queue: queue)
    queue.asyncAfter(deadline: .now() + 8) { settle(nil, nil, "no answer in 8 s") }
  }

  private func isScreen(name: String, txt: [[String]]) -> Bool {
    if name.lowercased().hasPrefix("esper") { return true }
    return txt.contains { $0.count == 2 && $0[1].lowercased().contains("esper") }
  }

  private static func format(_ host: NWEndpoint.Host) -> String? {
    switch host {
    case .ipv4(let address):
      return address.rawValue.map { String($0) }.joined(separator: ".")
    case .ipv6(let address):
      var bytes = [UInt8](address.rawValue)
      var text = [CChar](repeating: 0, count: Int(INET6_ADDRSTRLEN))
      guard inet_ntop(AF_INET6, &bytes, &text, socklen_t(INET6_ADDRSTRLEN)) != nil else { return nil }
      return String(cString: text)
    case .name(let name, _):
      return name
    @unknown default:
      return nil
    }
  }

  // MARK: Clipboard, share sheet, Settings

  @objc public func copyText(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(TextArgs.self)
    DispatchQueue.main.async {
      UIPasteboard.general.string = args.text
      invoke.resolve()
    }
  }

  /// The share sheet, so a log can go to Mail, Notes, Files or AirDrop.
  @objc public func shareText(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(TextArgs.self)
    DispatchQueue.main.async {
      guard let presenter = self.manager.viewController else {
        invoke.reject("the app has no window to show the share sheet on")
        return
      }
      let sheet = UIActivityViewController(activityItems: [args.text], applicationActivities: nil)
      if let popover = sheet.popoverPresentationController {
        // iPad shows it as a popover, which needs somewhere to point.
        popover.sourceView = presenter.view
        popover.sourceRect = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.midY, width: 0, height: 0)
        popover.permittedArrowDirections = []
      }
      presenter.present(sheet, animated: true)
      invoke.resolve()
    }
  }

  /// The app's own page in Settings (Local Network lives there). iOS doesn't let an app open the
  /// Wi-Fi page itself, so the page says how to get there.
  @objc public func openSettings(_ invoke: Invoke) {
    DispatchQueue.main.async {
      guard let url = URL(string: UIApplication.openSettingsURLString) else {
        invoke.reject("no Settings link on this iOS")
        return
      }
      UIApplication.shared.open(url) { opened in
        if opened { invoke.resolve() } else { invoke.reject("iOS wouldn't open Settings") }
      }
    }
  }
}

@_cdecl("init_plugin_kybernetics")
public func initPlugin() -> Plugin {
  return KyberneticsPlugin()
}
