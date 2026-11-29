import { assistant } from "./assistant";
import { money } from "./money";
import { pricing } from "./pricing";
import { shell } from "./shell";
import { system } from "./system";
import { trade } from "./trade";
import { v2 } from "./v2";

/** English sentence → Hindi (Devanagari). One file per area so parts can be edited independently. */
export const hi: Record<string, string> = { ...shell, ...trade, ...money, ...assistant, ...system, ...v2, ...pricing };
