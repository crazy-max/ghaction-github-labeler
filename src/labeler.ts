import {posix} from 'node:path';
import {matcher} from 'matcher';
import * as yaml from 'js-yaml';
import * as github from '@actions/github';
import * as core from '@actions/core';

import {Inputs} from './context.js';

export type Label = {
  name: string;
  color: string;
  description?: string;
  from_name?: string;
  ghaction_status?: LabelStatus;
  ghaction_log?: string;
};

export enum LabelStatus {
  Create,
  Update,
  Rename,
  Delete,
  Skip,
  Exclude,
  Error
}

export class Labeler {
  private readonly octokit;

  private readonly dryRun: boolean;
  private readonly skipDelete: boolean;
  private readonly exclude: string[];

  readonly labels: Promise<Label[]>;
  private readonly repoLabels: Promise<Label[]>;
  private readonly fileLabels: Promise<Label[]>;

  constructor(inputs: Inputs) {
    this.octokit = github.getOctokit(inputs.githubToken);
    this.dryRun = inputs.dryRun;
    this.skipDelete = inputs.skipDelete;
    this.exclude = inputs.exclude;
    this.repoLabels = this.getRepoLabels();
    this.fileLabels = this.loadLabelFiles(inputs.files, inputs.defaults);
    this.labels = this.computeActionLabels();
  }

  async run(): Promise<void> {
    let hasError = false;

    for (const label of await this.labels) {
      switch (label.ghaction_status) {
        case LabelStatus.Exclude: {
          this.logInfo(`${label.ghaction_log}`);
          break;
        }
        case LabelStatus.Create: {
          this.logInfo(`${label.ghaction_log}`);
          if (this.dryRun) {
            break;
          }
          hasError = !(await this.createLabel(label));
          break;
        }
        case LabelStatus.Update: {
          this.logInfo(`${label.ghaction_log}`);
          if (this.dryRun) {
            break;
          }
          hasError = !(await this.updateLabel(label));
          break;
        }
        case LabelStatus.Rename: {
          this.logInfo(`${label.ghaction_log}`);
          if (this.dryRun) {
            break;
          }
          hasError = !(await this.renameLabel(label));
          break;
        }
        case LabelStatus.Delete: {
          if (this.skipDelete) {
            this.logInfo(`⛔️ Skipping delete for '${label.name}' (inputs.skipDelete on)`);
            break;
          }
          this.logInfo(`${label.ghaction_log}`);
          if (this.dryRun) {
            break;
          }
          hasError = !(await this.deleteLabel(label));
          break;
        }
        case LabelStatus.Skip: {
          this.logInfo(`${label.ghaction_log}`);
          break;
        }
        case LabelStatus.Error: {
          this.logError(`${label.ghaction_log}`);
          hasError = true;
          break;
        }
        default: {
          this.logError(`🚫 '${label.name}' not processed`);
          hasError = true;
          break;
        }
      }
    }
    if (hasError) {
      throw new Error('Errors have occurred. Please check generated annotations.');
    }
  }

  private async createLabel(label: Label): Promise<boolean> {
    try {
      const params = {
        ...github.context.repo,
        name: label.name,
        color: label.color,
        description: label.description,
        mediaType: {
          previews: ['symmetra']
        }
      };
      await this.octokit.rest.issues.createLabel(params);
      return true;
    } catch (err) {
      core.error(`Cannot create "${label.name}" label: ${err.message}`);
      return false;
    }
  }

  private async updateLabel(label: Label): Promise<boolean> {
    try {
      const params = {
        ...github.context.repo,
        name: label.name,
        color: label.color,
        description: label.description,
        mediaType: {
          previews: ['symmetra']
        }
      };
      await this.octokit.rest.issues.updateLabel(params);
      return true;
    } catch (err) {
      core.error(`Cannot update "${label.name}" label: ${err.message}`);
      return false;
    }
  }

  private async renameLabel(label: Label): Promise<boolean> {
    try {
      const params = {
        ...github.context.repo,
        new_name: label.name,
        name: label.from_name,
        color: label.color,
        description: label.description,
        mediaType: {
          previews: ['symmetra']
        }
      };
      await this.octokit.rest.issues.updateLabel(params);
      return true;
    } catch (err) {
      core.error(`Cannot rename "${label.from_name}" label: ${err.message}`);
      return false;
    }
  }

  private async deleteLabel(label: Label): Promise<boolean> {
    try {
      const params = {
        ...github.context.repo,
        name: label.name
      };
      await this.octokit.rest.issues.deleteLabel(params);
      return true;
    } catch (err) {
      core.error(`Cannot delete "${label.name}" label: ${err.message}`);
      return false;
    }
  }

  private async getRepoLabels(): Promise<Label[]> {
    return (
      await this.octokit.paginate(this.octokit.rest.issues.listLabelsForRepo, {
        ...github.context.repo
      })
    ).map(label => {
      return {
        name: label.name,
        color: label.color,
        description: label.description || ''
      };
    });
  }

  private async loadLabelFiles(files: string[], defaults?: string): Promise<Label[]> {
    const localRepo = github.context.repo;
    const configs = await Promise.all(files.map(async file => ({file, labels: await this.loadLabelsFromYAML(file, localRepo, github.context.sha)})));

    if (!defaults) {
      return this.checkClaims(configs);
    }
    this.checkClaims(configs, true);

    const {owner, repo, path} = Labeler.parseDefaults(defaults, localRepo.owner);
    const file = `${owner}/${repo}:${path}`;
    const shared = this.checkClaims([{file, labels: await this.loadLabelsFromYAML(path, {owner, repo})}], true);
    const inherited = new Map(shared.map(label => [label.name, label]));
    const overrides = configs.map(({file, labels}) => ({
      file,
      labels: labels.map(label => {
        const target = inherited.get(label.name);
        const source = label.from_name ? inherited.get(label.from_name) : undefined;
        if (target && source && target !== source) {
          throw new Error(`Rename in ${file} matches two shared labels: "${label.from_name}" and "${label.name}"`);
        }
        const base = target ?? source;
        if (base) {
          inherited.delete(base.name);
        }
        return {...base, ...label};
      })
    }));

    return this.checkClaims([{file, labels: [...inherited.values()]}, ...overrides]);
  }

  private static parseDefaults(value: string, defaultOwner: string) {
    const source = value.includes(':') ? value : `${defaultOwner}/.github:${value}`;
    const match = /^([\w.-]+)\/([\w.-]+):([\s\S]*)$/.exec(source);
    if (!match) {
      throw new Error('Expected defaults repository in owner/repo:path format');
    }
    const [, owner, repo, path] = match;
    if ([owner, repo].some(part => part === '.' || part === '..')) {
      throw new Error('Expected defaults repository in owner/repo:path format');
    }
    if (!path || posix.isAbsolute(path) || path.split('/').includes('..') || /[\r\n]/.test(path)) {
      throw new Error('Expected defaults to contain a repository-relative path');
    }
    return {owner, repo, path};
  }

  private checkClaims(configs: {file: string; labels: Label[]}[], allowMissingColor = false): Label[] {
    const sources = new Map<string, string>();
    for (const {file, labels} of configs) {
      for (const label of labels) {
        if (!allowMissingColor && typeof label.color !== 'string') {
          throw new Error(`Expected a color for label "${label.name}" in ${file}`);
        }
        const names = [label.name];
        if (label.from_name && label.from_name.toLowerCase() !== label.name.toLowerCase()) {
          names.push(label.from_name);
        }
        for (const name of names) {
          const key = name.toLowerCase();
          const previous = sources.get(key);
          if (previous !== undefined) {
            const location = previous === file ? file : `${previous} and ${file}`;
            throw new Error(`Label "${name}" is claimed more than once in ${location}`);
          }
          sources.set(key, file);
        }
      }
    }
    return configs.flatMap(config => config.labels);
  }

  private async loadLabelsFromYAML(yamlFile: string, {owner, repo}: {owner: string; repo: string}, ref?: string): Promise<Label[]> {
    const path = posix.normalize(yamlFile);
    let response: Awaited<ReturnType<typeof this.octokit.rest.repos.getContent>>;
    try {
      response = await this.octokit.rest.repos.getContent({owner, repo, path, ref});
    } catch (err) {
      if (err.status === 404) {
        throw new Error(`Cannot find YAML file ${path} in ${owner}/${repo} at ${ref ?? 'the default branch'}`, {cause: err});
      }
      throw err;
    }
    const {data} = response;
    if (Array.isArray(data) || data.type !== 'file' || data.encoding !== 'base64') {
      throw new Error(`Cannot read ${owner}/${repo}:${path} as a base64-encoded file`);
    }
    core.info(`Loading labels from ${owner}/${repo}:${path}`);
    const labels = yaml.load(Buffer.from(data.content, 'base64').toString(), {schema: yaml.FAILSAFE_SCHEMA});
    if (!Array.isArray(labels)) {
      throw new Error(`Expected a list of labels in ${owner}/${repo}:${path}`);
    }
    for (const [index, label] of labels.entries()) {
      if (typeof label?.name !== 'string' || !label.name.trim()) {
        throw new Error(`Expected a non-empty label name in ${owner}/${repo}:${path} at entry ${index + 1}`);
      }
      if (label.from_name !== undefined && typeof label.from_name !== 'string') {
        throw new Error(`Expected a string from_name for label "${label.name}" in ${owner}/${repo}:${path}`);
      }
    }
    return labels;
  }

  private async computeActionLabels(): Promise<Label[]> {
    const labels = Array<Label>();
    const [repoLabels, fileLabels] = await Promise.all([this.repoLabels, this.fileLabels]);
    let exclusions: string[] = [];

    if (this.exclude.length > 0) {
      exclusions = matcher(
        repoLabels.map(label => label.name),
        this.exclude
      );
    }

    for (const fileLabel of fileLabels) {
      // Allow color hex codes (e.g., '#cccccc') to be set even though GitHub's API requires the # sign not to be present.
      fileLabel.color = this.sanitizeColorString(fileLabel.color);

      const repoLabel = await this.getRepoLabel(fileLabel.name);

      // Rename
      if (fileLabel.from_name) {
        if (repoLabel?.name) {
          labels.push({
            ...fileLabel,
            ghaction_status: LabelStatus.Skip,
            ghaction_log: `✅ Skipping rename '${fileLabel.from_name}' label to '${fileLabel.name}'. Already exists`
          });
          continue;
        }

        const repoFromLabel = await this.getRepoLabel(fileLabel.from_name);
        if (repoFromLabel) {
          if (exclusions.includes(repoFromLabel.name)) {
            labels.push({
              ...repoFromLabel,
              ghaction_status: LabelStatus.Exclude,
              ghaction_log: `🚫️ Excluding '${repoFromLabel.name}' from rename.`
            });
            continue;
          }
          labels.push({
            ...fileLabel,
            ghaction_status: LabelStatus.Rename,
            ghaction_log: `✨ Renaming '${repoFromLabel.name}' label to '${fileLabel.name}' and set color '${fileLabel.color}'${fileLabel.description ? ` and desc '${fileLabel.description}'` : ''}`
          });
          continue;
        }
      }

      // Update
      if (repoLabel) {
        if (exclusions.includes(repoLabel.name)) {
          labels.push({
            ...fileLabel,
            ghaction_status: LabelStatus.Exclude,
            ghaction_log: `🚫️ Excluding '${fileLabel.name}' from update.`
          });
          continue;
        }

        if (fileLabel.color == repoLabel.color && fileLabel.description == repoLabel.description) {
          labels.push({
            ...fileLabel,
            ghaction_status: LabelStatus.Skip,
            ghaction_log: `✅ Skipping update for '${fileLabel.name}' label. Same color and description`
          });
          continue;
        }

        labels.push({
          ...fileLabel,
          ghaction_status: LabelStatus.Update,
          ghaction_log: `🔨 Updating '${fileLabel.name}' label with color '${fileLabel.color}'${fileLabel.description ? ` and desc '${fileLabel.description}'` : ''}`
        });
        continue;
      }

      // Create
      labels.push({
        ...fileLabel,
        ghaction_status: LabelStatus.Create,
        ghaction_log: `🎨 Creating '${fileLabel.name}' label with color '${fileLabel.color}'${fileLabel.description ? ` and desc '${fileLabel.description}'` : ''}`
      });
    }

    // Delete
    for (const repoLabel of repoLabels) {
      if (await this.getFileLabel(repoLabel.name)) {
        continue;
      }
      if (exclusions.includes(repoLabel.name)) {
        labels.push({
          ...repoLabel,
          ghaction_status: LabelStatus.Exclude,
          ghaction_log: `🚫️ Excluding '${repoLabel.name}' from deletion.`
        });
        continue;
      }
      labels.push({
        ...repoLabel,
        ghaction_status: LabelStatus.Delete,
        ghaction_log: `🔫 Deleting '${repoLabel.name}'`
      });
    }

    return labels;
  }

  private async getRepoLabel(name: string): Promise<Label | undefined> {
    const repoLabels = await this.repoLabels;
    return repoLabels.find(repoLabel => repoLabel.name === name);
  }

  private async getFileLabel(name: string): Promise<Label | undefined> {
    const fileLabels = await this.fileLabels;
    return fileLabels.find(fileLabel => name === fileLabel.name || name === fileLabel.from_name);
  }

  async printRepoLabels() {
    const labels = Array<Label>();
    const repoLabels = await this.repoLabels;
    for (const repoLabel of repoLabels) {
      labels.push({
        name: repoLabel.name,
        color: repoLabel.color,
        description: repoLabel.description
      });
    }
    core.info(`👉 Current labels\n${yaml.dump(labels).toString()}`);
  }

  private sanitizeColorString(color: string) {
    return color.replace(/^#/, '');
  }

  private logInfo(message: string) {
    core.info(`${this.dryRun ? '[dryrun] ' : ''}${message}`);
  }

  private logError(message: string) {
    core.error(`${this.dryRun ? '[dryrun] ' : ''}${message}`);
  }
}
