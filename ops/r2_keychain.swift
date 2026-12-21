import Foundation
import Security

// One new item per attempt. Never read or overwrite existing recovery keys.
guard CommandLine.arguments.count == 2, UUID(uuidString: CommandLine.arguments[1]) != nil,
      let value = readLine(), value.utf8.count == 129 else { exit(2) }
let id = CommandLine.arguments[1]
let attributes: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "Neko Studio R2 recovery",
    kSecAttrAccount as String: id,
    kSecAttrLabel as String: "Neko Studio R2 recovery " + id,
    kSecValueData as String: Data(value.utf8)
]
let status = SecItemAdd(attributes as CFDictionary, nil)
if status != errSecSuccess {
    fputs("Keychain save failed (\(status)); nothing sent.\n", stderr)
    exit(1)
}
