import "dotenv/config";
import { addressesOf, invitation } from "./addresses.js";
import { OneCode } from "./devices.js";
import { codeFile } from "./door.js";
import { gateFrom } from "./gate.js";

const gateway = process.env.TRON_MODE === "gateway" || process.argv.includes("--gateway");
const gate = gateFrom(process.env, { inApp: false, gateway });

if (gate.codes) {
  const addresses = addressesOf(process.env.TRON_HOST || "0.0.0.0", Number(process.env.TRON_PORT) || 3888);
  console.log(invitation(new OneCode(codeFile).make().code, addresses));
} else {
  console.log(gate.needs ? "This server is a gateway and asks for TRON_PASSWORD." : "Nobody has to sign in at this server.");
}
