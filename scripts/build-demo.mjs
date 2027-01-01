// Builds the frontend against the made-up directory in src/lib/demo.ts.
// The result never talks to Active Directory. Used by `npm run demo:build`.
import { build } from "vite";

process.env.VITE_CANOPY_DEMO = "1";
await build();
