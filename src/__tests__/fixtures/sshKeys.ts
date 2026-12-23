import ssh2 from "ssh2";

type Locked = { passphrase: string; cipher: string; rounds: number };

/** A key for tests. The library cuts one in 256, those that begin with a zero, and cannot read them itself. */
export function sshKey(locked?: Locked): { private: string; public: string } {
  const key = locked ? ssh2.utils.generateKeyPairSync("ed25519", locked) : ssh2.utils.generateKeyPairSync("ed25519");
  return ssh2.utils.parseKey(key.private, locked?.passphrase) instanceof Error ? sshKey(locked) : key;
}
