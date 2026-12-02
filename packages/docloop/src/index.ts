export { docloop } from './integration.js';
export { docloop as default } from './integration.js';
export type { DocloopPluginOptions, DocloopSnapshot } from './integration.js';
export { resolveDocloopMode } from './loaders.js';
export type { DocloopBuildMode } from './loaders.js';

export { docloopSchema, DOCLOOP_STATUSES, DOCLOOP_KINDS } from './schema.js';
export type { DocloopFrontmatter, DocloopStatus, DocloopKind } from './schema.js';

export {
  DIRECTIVE_VOCABULARY,
  DIRECTIVE_BY_NAME,
  STARLIGHT_ASIDE_NAMES,
  CORE_VOCABULARY,
  MERMAID_SPEC,
  isProjectComponentSpec,
  loadVocabulary,
  loadVocabularySync,
  projectComponentJsonSchema,
  generateSkillReferenceMarkdown,
  generateVocabularyMarkdown,
} from './vocabulary.js';
export { generateSiteReferenceBody, renderReferenceExampleHtml } from './reference.js';
export type {
  DirectiveSpec,
  DirectiveAttrSpec,
  DirectiveKind,
  ProjectComponentJson,
  ProjectComponentSpec,
  ComposedDirectiveSpec,
  DocloopVocabulary,
} from './vocabulary.js';

export { remarkDocloop, satteriDocloopPlugin, buildDirectiveElement, buildMermaidElement } from './remark.js';
export type { DocloopRemarkOptions, DocloopRepoConfig } from './remark.js';

export { resolveCodeSnippetSync, inferCodeLang, MAX_CODE_REF_LINES } from './code-ref.js';
export type { CodeRefResolution, CodeRefSuccess, CodeRefFailure } from './code-ref.js';

export {
  parseDoc,
  MAX_SEEN_BYTES,
  capSectionSnapshot,
  normalizeSectionWhitespace,
  extractAnchorSections,
  extractAnchorSection,
} from './doc-model.js';
export type {
  ParsedDoc,
  DocHeading,
  DocAsk,
  DocAskOption,
  DocDecision,
  DocEmbed,
  DocFileRef,
  DocCodeRef,
  DocAgentBlock,
  DocInlineVisualHtml,
  DocOptionItem,
  DocOptionsGroup,
  DocBlock,
  DocUnknownDirective,
} from './doc-model.js';

export {
  buildLlmsIndexMarkdown,
  queryContextForFile,
  normalizeRepoRelativeFile,
} from './context.js';
export type {
  ContextFileMatch,
  ContextRetiresWarning,
  ContextQueryResult,
} from './context.js';

export {
  loadProject,
  findRepoRoot,
  resolveSiteRoot,
  docIdFromFilePath,
} from './project.js';
export type { LoadedDoc, LoadedProject } from './project.js';

export {
  feedbackEventSchema,
  FEEDBACK_STANCES,
  normalizeDocId,
  resolveFeedbackLogPath,
  parseFeedbackJsonl,
  foldFeedback,
  readDocFeedback,
  appendFeedbackEvent,
  listFeedbackDocIds,
} from './feedback.js';
export type {
  FeedbackEvent,
  FeedbackKind,
  FeedbackAuthor,
  FeedbackStance,
  FeedbackThread,
  FoldedFeedback,
  NewFeedbackInput,
} from './feedback.js';

export { checkProject, collectAllDecisions, getLegacySummary } from './check.js';
export type { CheckIssue, CheckResult, CheckSummary, CheckSeverity } from './check.js';

export {
  BUILTIN_THEMES,
  REQUIRED_THEME_TOKENS,
  parseThemeTokensCss,
  validateThemeDirectory,
  resolveTheme,
  detectCustomThemeDir,
  generateThemeTokensTableMarkdown,
} from './theme-contract.js';
export type {
  BuiltinThemeName,
  ThemeTokenSpec,
  ParsedThemeTokens,
  ThemeValidationResult,
  ResolvedTheme,
} from './theme-contract.js';

export { promoteDoc } from './promote.js';
export type { PromoteResult } from './promote.js';

export {
  startDocloopServer,
  DocloopServerPlugin,
  detectAstroBaseUrl,
  injectLiveMetaIntoHtml,
  BuilderService,
  EventStreamService,
  WatcherService,
  HttpServerService,
} from './server/index.js';
export type {
  DocloopServeConfig,
  RunningDocloopServer,
  BuilderStatus,
  LiveSseEvent,
} from './server/index.js';
