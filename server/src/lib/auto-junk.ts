import type { SecurityVerdict } from './phishing.js';
import type { SecuritySettings } from './phishing-rules.js';

/** AI-only risk warnings never cause phishing quarantine. Spam classification is a separate opt-in. */
export function autoJunkReason(
  settings: Pick<SecuritySettings, 'autoJunkDangerous' | 'autoJunkSpam'>,
  local: SecurityVerdict,
  resolved: SecurityVerdict,
  category?: string | null,
): 'dangerous' | 'spam' | null {
  if (settings.autoJunkDangerous && resolved === 'dangerous' && local !== 'safe') return 'dangerous';
  if (settings.autoJunkSpam && category === 'spam') return 'spam';
  return null;
}
