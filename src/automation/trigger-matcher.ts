import { z } from "zod";

export const normalizationSchema = z.object({ caseInsensitive: z.boolean(), accentInsensitive: z.boolean() }).strict();
export const keywordTriggerConfigSchema = z.object({
  matchMode: z.enum(["exact", "contains"]), keywords: z.array(z.string().trim().min(1).max(120)).min(1).max(50),
  normalization: normalizationSchema,
  mediaScope: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("all") }).strict(),
    z.object({ mode: z.literal("selected"), mediaIds: z.array(z.string().min(1).max(200)).min(1).max(100) }).strict(),
  ]).optional(),
}).strict();

export type KeywordTriggerConfig = z.infer<typeof keywordTriggerConfigSchema>;

export function normalizeTriggerText(value: string, normalization: KeywordTriggerConfig["normalization"]) {
  let output = value.trim();
  if (normalization.accentInsensitive) output = output.normalize("NFD").replace(/\p{Diacritic}/gu, "");
  if (normalization.caseInsensitive) output = output.toLocaleLowerCase("pt-BR");
  return output;
}

export function matchKeyword(config: KeywordTriggerConfig, text: string) {
  const actual = normalizeTriggerText(text, config.normalization);
  const keywords = config.keywords.map((keyword) => normalizeTriggerText(keyword, config.normalization));
  const keyword = keywords.find((candidate) => config.matchMode === "exact" ? actual === candidate : actual.includes(candidate));
  return { matched: Boolean(keyword), keyword: keyword ?? null, normalizedInput: actual };
}

export function evaluateCommentTrigger(input: {
  config: KeywordTriggerConfig; text?: string; mediaId?: string; authorId?: string; accountId?: string;
}) {
  if (!input.authorId) return { matched: false, reason: "comment_author_missing" } as const;
  if (input.authorId === input.accountId) return { matched: false, reason: "own_comment" } as const;
  if (!input.text) return { matched: false, reason: "comment_text_missing" } as const;
  if (input.config.mediaScope?.mode === "selected" && (!input.mediaId || !input.config.mediaScope.mediaIds.includes(input.mediaId))) {
    return { matched: false, reason: "media_out_of_scope" } as const;
  }
  const match = matchKeyword(input.config, input.text);
  return match.matched ? { matched: true, reason: "keyword_matched", keyword: match.keyword } as const
    : { matched: false, reason: "keyword_not_matched" } as const;
}

export function previewKeywordTrigger(config: KeywordTriggerConfig, examples: string[]) {
  return examples.map((example) => ({ example, ...matchKeyword(config, example) }));
}
