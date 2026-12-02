export type DocloopBuildMode = 'preview' | 'production';

export function resolveDocloopMode(
  optionMode?: DocloopBuildMode,
  command?: string,
): DocloopBuildMode {
  if (optionMode === 'preview' || optionMode === 'production') {
    return optionMode;
  }
  const envMode = process.env.DOCLOOP_MODE;
  if (envMode === 'preview' || envMode === 'production') {
    return envMode;
  }
  const resolved = process.env.DOCLOOP_RESOLVED_MODE;
  if (resolved === 'preview' || resolved === 'production') {
    return resolved;
  }
  return command === 'dev' ? 'preview' : 'production';
}

export function resolveModeForLoader(): DocloopBuildMode {
  const resolved = process.env.DOCLOOP_RESOLVED_MODE;
  if (resolved === 'preview' || resolved === 'production') {
    return resolved;
  }
  const envMode = process.env.DOCLOOP_MODE;
  if (envMode === 'preview' || envMode === 'production') {
    return envMode;
  }
  return 'production';
}
