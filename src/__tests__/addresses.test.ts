import os from "node:os";
import { afterEach, expect, it, vi } from "vitest";
import { addressesOf } from "../../server/addresses";

afterEach(() => void vi.restoreAllMocks());

const at = (address: string, family = "IPv4", internal = false) => ({ address, family, internal }) as os.NetworkInterfaceInfo;

it("names the addresses that another device can reach, and none of a virtual machine", () => {
  vi.spyOn(os, "networkInterfaces").mockReturnValue({
    lo0: [at("127.0.0.1", "IPv4", true)],
    en0: [at("fe80::1", "IPv6"), at("192.168.1.20")],
    utun4: [at("100.84.12.7")],
    bridge100: [at("192.168.64.1")],
    "vEthernet (WSL (Hyper-V firewall))": [at("172.20.0.1")],
    docker0: [at("172.17.0.1")],
    br0: [at("192.168.1.21")],
  });
  expect(addressesOf("0.0.0.0", 3888)).toEqual(["http://192.168.1.20:3888", "http://100.84.12.7:3888", "http://192.168.1.21:3888"]);
  expect(addressesOf("127.0.0.1", 3888)).toEqual(["http://localhost:3888"]);
  vi.spyOn(os, "networkInterfaces").mockReturnValue({ docker0: [at("172.17.0.1")] });
  expect(addressesOf("0.0.0.0", 3888)).toEqual(["http://localhost:3888"]);
});
