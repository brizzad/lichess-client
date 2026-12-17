import { useMemo, useState } from 'react';
import {
  EASY_SCRIPT_RECIPES,
  computeDefaultPluginEntry,
  escapeHtml,
  inferPermissionsFromScript,
  isReservedPluginId,
  validatePluginManifest,
  type LccAccount,
  type PluginCategory,
  type PluginManifest,
  type PluginPermission,
  type PluginSubmissionInput,
} from '@lichessreview/review-core';

/** Submission form state (the Create / Submit tab). */
export function useSubmissionFormState() {
  const [subName, setSubName] = useState('');
  const [subId, setSubId] = useState('');
  const [idTouched, setIdTouched] = useState(false);
  const [subVersion, setSubVersion] = useState('1.0.0');
  const [subAuthor, setSubAuthor] = useState('');
  const [subCategory, setSubCategory] = useState<PluginCategory>('utility');
  const [subDescription, setSubDescription] = useState('');
  const [subRepo, setSubRepo] = useState('');
  const [subHomepage, setSubHomepage] = useState('');
  const [subHosts, setSubHosts] = useState('');
  const [subPermissions, setSubPermissions] = useState<PluginPermission[]>(['lichess-dom']);
  const [subFairPlay, setSubFairPlay] = useState(true);
  const [subPluginPath, setSubPluginPath] = useState('');
  const [subGitRef, setSubGitRef] = useState('');
  const [useEasyScript, setUseEasyScript] = useState(false);
  const [easyScriptCode, setEasyScriptCode] = useState(EASY_SCRIPT_RECIPES[0].code);
  const [copiedManifest, setCopiedManifest] = useState(false);
  return {
    subName,
    setSubName,
    subId,
    setSubId,
    idTouched,
    setIdTouched,
    subVersion,
    setSubVersion,
    subAuthor,
    setSubAuthor,
    subCategory,
    setSubCategory,
    subDescription,
    setSubDescription,
    subRepo,
    setSubRepo,
    subHomepage,
    setSubHomepage,
    subHosts,
    setSubHosts,
    subPermissions,
    setSubPermissions,
    subFairPlay,
    setSubFairPlay,
    subPluginPath,
    setSubPluginPath,
    subGitRef,
    setSubGitRef,
    useEasyScript,
    setUseEasyScript,
    easyScriptCode,
    setEasyScriptCode,
    copiedManifest,
    setCopiedManifest,
  };
}

export type SubmissionFormState = ReturnType<typeof useSubmissionFormState>;

/** Manifest, validation and preview derived from the submission form. */
export function useSubmissionDerived(form: SubmissionFormState, lccAccount: LccAccount | null, isDesktop: boolean) {
  const {
    subName,
    subId,
    subVersion,
    subAuthor,
    subCategory,
    subDescription,
    subRepo,
    subHomepage,
    subHosts,
    subPermissions,
    subFairPlay,
    useEasyScript,
    easyScriptCode,
  } = form;

  const effectivePermissions = useMemo(() => {
    if (!useEasyScript || !easyScriptCode.trim()) return subPermissions;
    const inferred = inferPermissionsFromScript(easyScriptCode) as PluginPermission[];
    return Array.from(new Set<PluginPermission>([...subPermissions, ...inferred]));
  }, [subPermissions, useEasyScript, easyScriptCode]);

  const submissionEntry = useMemo(
    () => computeDefaultPluginEntry(effectivePermissions, useEasyScript),
    [effectivePermissions, useEasyScript]
  );

  const effectiveAuthor = lccAccount ? `@${lccAccount.username}` : subAuthor.trim();

  const submissionInput: PluginSubmissionInput = useMemo(
    () => ({
      id: subId.trim(),
      name: subName.trim(),
      version: subVersion.trim(),
      author: effectiveAuthor,
      description: subDescription.trim(),
      category: subCategory,
      permissions: effectivePermissions,
      repository: subRepo.trim(),
      homepage: subHomepage.trim() || undefined,
      fairPlaySafe: subFairPlay,
      entry: submissionEntry,
      ...(effectivePermissions.includes('network')
        ? { hosts: subHosts.split(/[\s,]+/).map((h) => h.trim()).filter(Boolean) }
        : {}),
      ...(useEasyScript && easyScriptCode.trim() ? { easyScriptCode } : {}),
    }),
    [
      subHosts,
      subId,
      subName,
      subVersion,
      effectiveAuthor,
      subDescription,
      subCategory,
      effectivePermissions,
      subRepo,
      subHomepage,
      subFairPlay,
      submissionEntry,
      useEasyScript,
      easyScriptCode,
    ]
  );

  const localStarterValidation = useMemo(() => {
    const base = validatePluginManifest({
      ...submissionInput,
      author: submissionInput.author || 'local-dev',
      repository: submissionInput.repository || undefined,
    });
    const errors = [...base.errors];
    if (isReservedPluginId(submissionInput.id)) {
      errors.push(`"${submissionInput.id}" is reserved for a built-in plugin.`);
    }
    return { valid: errors.length === 0, errors, manifest: base.manifest };
  }, [submissionInput]);

  const submissionOnlyErrors = useMemo(() => {
    const errs: string[] = [];
    if (isDesktop && !lccAccount) {
      errs.push('Sign in with Lichess (for verified @author attribution in the Community Directory).');
    } else if (!submissionInput.author) {
      errs.push('Author name is required for community submissions.');
    }
    if (!submissionInput.repository) {
      errs.push('Public GitHub Repository URL (https://github.com/owner/repo).');
    } else if (!/^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/?$/.test(submissionInput.repository)) {
      errs.push('Repository must be a public GitHub URL (https://github.com/owner/repo).');
    }
    return errs;
  }, [submissionInput, isDesktop, lccAccount]);

  const submissionValidation = useMemo(() => {
    const errors = [...localStarterValidation.errors, ...submissionOnlyErrors];
    return { valid: errors.length === 0, errors, manifest: localStarterValidation.manifest };
  }, [localStarterValidation, submissionOnlyErrors]);

  const generatedManifestJson = useMemo(() => {
    const obj = localStarterValidation.manifest ?? {
      ...submissionInput,
      author: submissionInput.author || 'your-handle',
    };
    return JSON.stringify(obj, null, 2);
  }, [localStarterValidation, submissionInput]);

  return {
    effectivePermissions,
    submissionEntry,
    effectiveAuthor,
    submissionInput,
    localStarterValidation,
    submissionOnlyErrors,
    submissionValidation,
    generatedManifestJson,
  };
}

export type SubmissionDerived = ReturnType<typeof useSubmissionDerived>;

export function buildStarterFiles(
  manifest: PluginManifest,
  useEasyScript: boolean,
  easyScriptCode: string
): Record<string, string> {
  const files: Record<string, string> = {
    'manifest.json': JSON.stringify(manifest, null, 2),
  };
  if (manifest.entry?.css) {
    files[manifest.entry.css] = `/* ${manifest.name} (${manifest.id}) — custom CSS injected on lichess.org */\n`;
  }
  if (manifest.entry?.script) {
    files[manifest.entry.script] =
      useEasyScript && easyScriptCode.trim()
        ? easyScriptCode.trim() + '\n'
        : `// ${manifest.name} (${manifest.id})\nconsole.log('[Outpost Plugin] Loaded ${manifest.id}');\n`;
  }
  if (manifest.entry?.page) {
    const safeName = escapeHtml(manifest.name);
    const safeDesc = escapeHtml(manifest.description);
    files[manifest.entry.page] = `<!doctype html>\n<html lang="en"><head><meta charset="UTF-8"><title>${safeName}</title></head><body style="background:#161512;color:#ececec;font-family:system-ui,sans-serif;padding:24px;"><h1>${safeName}</h1><p>${safeDesc}</p></body></html>\n`;
  }
  return files;
}
