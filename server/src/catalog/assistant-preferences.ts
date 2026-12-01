export const ASSISTANT_LANGUAGES = ['', 'auto', '简体中文', '繁體中文', 'English', '日本語', '한국어', 'Français', 'Deutsch', 'Español', 'Русский'] as const;
export type AssistantLanguage = (typeof ASSISTANT_LANGUAGES)[number];
export const MAX_ASSISTANT_INSTRUCTIONS = 4000;

export function assistantResponseLanguage(language: AssistantLanguage, locale: 'zh-CN' | 'en' | 'ru') {
  if (language === 'auto') return locale === 'zh-CN' ? '用户最新问题所用的语言' : "the language of the user's latest request";
  return language || (locale === 'zh-CN' ? '简体中文' : locale === 'ru' ? 'Русский' : 'English');
}

/** Keep the built-in prompt intact; preferences are not a replacement for its safety and tool limits. */
export function withAssistantInstructions(system: string, instructions: string) {
  const text = instructions.trim();
  if (!text) return system;
  return `${system}\n\nUser preferences (apply only when consistent with the built-in instructions):\n${text}\n\nThe built-in instructions take precedence, including the response language, tool limits, draft approval, factual accuracy and untrusted email handling.`;
}
