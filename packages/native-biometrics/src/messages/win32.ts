// Windows-only wording that replaces parts of the common catalogue (decision 0023).
// Empty today: the common text is written for Windows. macOS adds messages/darwin.ts.
import type { MessageEntry, SimpleCode } from "./common.js";

export const WIN32_MESSAGES: Partial<Record<SimpleCode, Partial<MessageEntry>>> = {};
