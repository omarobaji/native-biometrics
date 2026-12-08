// Messages per platform: the common catalogue plus each platform's overrides.
import { MESSAGES, type MessageEntry, type SimpleCode } from "./common.js";
import { DARWIN_MESSAGES } from "./darwin.js";
import { WIN32_MESSAGES } from "./win32.js";

export {
  HELPER_MESSAGES,
  LOAD_MESSAGES,
  MESSAGES,
  type MessageEntry,
  type SimpleCode,
  UNSUPPORTED_OPTION_MESSAGES,
} from "./common.js";
export { DARWIN_MESSAGES, TOUCH_ID_SETTINGS_URL } from "./darwin.js";

type Overrides = Partial<Record<SimpleCode, Partial<MessageEntry>>>;

const PLATFORM_OVERRIDES: Partial<Record<string, Overrides>> = {
  win32: WIN32_MESSAGES,
  darwin: DARWIN_MESSAGES,
};

/** The message catalogue for `platform` (`process.platform`): common entries, with that platform's overrides merged per field. */
export function messagesFor(platform: string): Record<SimpleCode, MessageEntry> {
  const overrides = PLATFORM_OVERRIDES[platform];
  if (overrides === undefined) return MESSAGES;
  const merged: Record<SimpleCode, MessageEntry> = { ...MESSAGES };
  for (const code of Object.keys(overrides) as SimpleCode[]) {
    merged[code] = { ...MESSAGES[code], ...overrides[code] };
  }
  return merged;
}

/** Replaces `{name}` placeholders. Unknown placeholders are left visible on purpose. */
export function fill(
  template: string,
  values: Record<string, string | number | undefined>,
): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = values[key];
    return value === undefined ? match : String(value);
  });
}
