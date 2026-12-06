import * as core from '@actions/core';

export interface Inputs {
  githubToken: string;
  defaults?: string;
  files: string[];
  skipDelete: boolean;
  dryRun: boolean;
  exclude: string[];
}

export async function getInputs(): Promise<Inputs> {
  const files = core.getMultilineInput('files').filter(Boolean);
  const defaults = core.getInput('defaults');
  return {
    githubToken: core.getInput('github-token'),
    defaults: defaults,
    files: files.length || defaults ? files : ['.github/labels.yml'],
    skipDelete: core.getBooleanInput('skip-delete'),
    dryRun: core.getBooleanInput('dry-run'),
    exclude: await getInputList('exclude')
  };
}

export async function getInputList(name: string): Promise<string[]> {
  const items = core.getInput(name);
  if (items == '') {
    return [];
  }
  return items.split(/\r?\n/).reduce<string[]>(
    (acc, line) =>
      acc
        .concat(line.split(','))
        .filter(pat => pat)
        .map(pat => pat.trim()),
    []
  );
}
