import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import * as github from '@actions/github';
import * as fs from 'fs';
import * as path from 'path';

import {Inputs} from '../src/context.js';
import {Labeler, LabelStatus} from '../src/labeler.js';

const fixturesDir = path.join(__dirname, 'fixtures');

const {getRepoLabelsMock, getContentMock} = vi.hoisted(() => ({getRepoLabelsMock: vi.fn(), getContentMock: vi.fn()}));
vi.mock('@actions/github', async importOriginal => ({
  ...(await importOriginal<typeof import('@actions/github')>()),
  getOctokit: () => ({paginate: getRepoLabelsMock, rest: {issues: {}, repos: {getContent: getContentMock}}})
}));

function fileResponse(content: string) {
  return {data: {type: 'file', encoding: 'base64', content: Buffer.from(content).toString('base64')}};
}

function readLabelsFixture(repoPath: string): string {
  const fixture = repoPath.split(/[\\/]/).pop();
  return fs.readFileSync(path.join(fixturesDir, fixture), 'utf-8');
}

beforeEach(() => {
  vi.stubEnv('GITHUB_REPOSITORY', 'crazy-max/ghaction-github-labeler');
  getRepoLabelsMock.mockResolvedValue(JSON.parse(fs.readFileSync(path.join(fixturesDir, 'repoLabels.json'), 'utf-8')));
  getContentMock.mockImplementation(async ({path}) => fileResponse(readLabelsFixture(path)));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

const cases = [
  [
    'labels.update.yml',
    {
      githubToken: 'n/a',
      yamlFile: 'tests/fixtures/labels.update.yml',
      skipDelete: true,
      dryRun: true,
      exclude: []
    },
    {
      skip: 12,
      exclude: 0,
      create: 2,
      update: 2,
      rename: 1,
      delete: 6,
      error: 0
    }
  ],
  [
    'labels.exclude1.yml',
    {
      githubToken: 'n/a',
      yamlFile: 'tests/fixtures/labels.exclude1.yml',
      skipDelete: true,
      dryRun: true,
      exclude: ['* d*', '*enhancement', '*fix']
    },
    {
      skip: 11,
      exclude: 5,
      create: 1,
      update: 1,
      rename: 0,
      delete: 4,
      error: 0
    }
  ],
  [
    'labels.exclude2.yml',
    {
      githubToken: 'n/a',
      yamlFile: 'tests/fixtures/labels.exclude2.yml',
      skipDelete: true,
      dryRun: true,
      exclude: ['*fix']
    },
    {
      skip: 16,
      exclude: 1,
      create: 1,
      update: 0,
      rename: 0,
      delete: 4,
      error: 0
    }
  ],
  [
    'labels.hexcodes.yml',
    {
      githubToken: 'n/a',
      yamlFile: 'tests/fixtures/labels.hexcodes.yml',
      skipDelete: true,
      dryRun: true,
      exclude: []
    },
    {
      skip: 10,
      exclude: 0,
      create: 0,
      update: 0,
      rename: 0,
      delete: 11,
      error: 0
    }
  ],
  [
    'labels.failsafe_schema.yml',
    {
      githubToken: 'n/a',
      yamlFile: 'tests/fixtures/labels.failsafe_schema.yml',
      skipDelete: true,
      dryRun: true,
      exclude: []
    },
    {
      skip: 2,
      exclude: 0,
      create: 1,
      update: 2,
      rename: 1,
      delete: 16,
      error: 0
    }
  ]
];

describe('run', () => {
  test.each(cases)('given %p', async (name, inputs, expected) => {
    const labeler = new Labeler(inputs as Inputs);
    await labeler.printRepoLabels();
    console.log(
      (await labeler.labels).map(label => {
        return label.ghaction_log;
      })
    );

    const res = {
      skip: 0,
      exclude: 0,
      create: 0,
      update: 0,
      rename: 0,
      delete: 0,
      error: 0
    };
    const labels = await labeler.labels;
    for (const label of labels) {
      switch (label.ghaction_status) {
        case LabelStatus.Exclude: {
          res.exclude++;
          break;
        }
        case LabelStatus.Create: {
          res.create++;
          break;
        }
        case LabelStatus.Update: {
          res.update++;
          break;
        }
        case LabelStatus.Rename: {
          res.rename++;
          break;
        }
        case LabelStatus.Delete: {
          res.delete++;
          break;
        }
        case LabelStatus.Skip: {
          res.skip++;
          break;
        }
        case LabelStatus.Error: {
          res.error++;
          break;
        }
      }
    }

    expect(res).toEqual(expected);
    await expect(labeler.run()).resolves.toBeUndefined();
  });
});

describe('configuration loading', () => {
  const inputs = {githubToken: 'n/a', yamlFile: 'labels.yml', skipDelete: false, dryRun: false, exclude: []};

  test('rejects a blank config instead of deleting all labels', async () => {
    getContentMock.mockResolvedValueOnce(fileResponse('# only a comment'));
    await expect(new Labeler(inputs).run()).rejects.toThrow('input is empty');
  });

  test('reports missing config without waiting for a slow label listing', async () => {
    let finishListing: (labels: []) => void;
    getRepoLabelsMock.mockReturnValue(new Promise(resolve => (finishListing = resolve)));
    getContentMock.mockRejectedValue({status: 404});
    const labeler = new Labeler({...inputs, exclude: ['keep']});
    try {
      await expect(Promise.all([labeler.printRepoLabels(), labeler.labels])).rejects.toThrow('Cannot find YAML file');
    } finally {
      finishListing([]);
    }
  });

  test('loads labels from the GitHub API when the YAML file is not checked out', async () => {
    getRepoLabelsMock.mockResolvedValueOnce([]);
    getContentMock.mockResolvedValueOnce(
      fileResponse(`
- name: api
  color: "#123456"
  description: from api
`)
    );

    const labeler = new Labeler({
      githubToken: 'n/a',
      yamlFile: './.github/api-labels.yml',
      skipDelete: true,
      dryRun: true,
      exclude: []
    });

    const labels = await labeler.labels;

    expect(getContentMock).toHaveBeenCalledTimes(1);
    expect(getContentMock).toHaveBeenCalledWith({owner: 'crazy-max', repo: 'ghaction-github-labeler', path: '.github/api-labels.yml', ref: github.context.sha});
    expect(labels).toEqual([
      expect.objectContaining({
        name: 'api',
        color: '123456',
        description: 'from api',
        ghaction_status: LabelStatus.Create
      })
    ]);
  });
});
