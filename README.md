[![GitHub release](https://img.shields.io/github/release/crazy-max/ghaction-github-labeler.svg?style=flat-square)](https://github.com/crazy-max/ghaction-github-labeler/releases/latest)
[![GitHub marketplace](https://img.shields.io/badge/marketplace-github--labeler-blue?logo=github&style=flat-square)](https://github.com/marketplace/actions/github-labeler)
[![Test workflow](https://img.shields.io/github/actions/workflow/status/crazy-max/ghaction-github-labeler/test.yml?branch=master&label=test&logo=github&style=flat-square)](https://github.com/crazy-max/ghaction-github-labeler/actions?workflow=test)
[![Codecov](https://img.shields.io/codecov/c/github/crazy-max/ghaction-github-labeler?logo=codecov&style=flat-square)](https://codecov.io/gh/crazy-max/ghaction-github-labeler)
[![Become a sponsor](https://img.shields.io/badge/sponsor-crazy--max-181717.svg?logo=github&style=flat-square)](https://github.com/sponsors/crazy-max)
[![Paypal Donate](https://img.shields.io/badge/donate-paypal-00457c.svg?logo=paypal&style=flat-square)](https://www.paypal.me/crazyws)

## About

GitHub Action to manage labels on GitHub (create/rename/update/delete) as code.

![GitHub Labeler](.github/ghaction-github-labeler.png)

___

* [Usage](#usage)
  * [Workflow](#workflow)
  * [YAML configuration](#yaml-configuration)
* [Customizing](#customizing)
  * [inputs](#inputs)
* [Contributing](#contributing)
* [License](#license)

## Usage

### Workflow

```yaml
name: github

on:
  push:
    branches:
      - 'main'
    paths:
      - '.github/labels.yml'
      - '.github/workflows/labels.yml'
  pull_request:
    paths:
      - '.github/labels.yml'
      - '.github/workflows/labels.yml'

jobs:
  labeler:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      issues: write
    steps:
      -
        name: Run Labeler
        uses: crazy-max/ghaction-github-labeler@v6
        with:
          files: .github/labels.yml
          dry-run: ${{ github.event_name == 'pull_request' }}
          exclude: |
            help*
            *issue
```

The action reads the label configuration from the workflow repository at the
workflow SHA through the GitHub API. Use a repository-relative path with
forward slashes and a token with `contents: read`. No checkout is required.

Use `files` to list one or more paths, one per line. When using the workflow
above, include each listed file in both the push and pull request path filters
so editing any configuration file triggers synchronization.

```yaml
with:
  files: |
    .github/shared-labels.yml
    .github/project-labels.yml
```

The action reads every listed file before changing any labels. Labels absent
from the combined list are candidates for deletion. Each label name, including
a rename source (`from_name`), may be claimed by only one definition. Conflict
detection ignores case. Conflicts fail the run rather than letting file order
decide which definition wins.

To share defaults, set `defaults` to a file path in the owner's
[`.github` repository](https://docs.github.com/en/communities/setting-up-your-project-for-healthy-contributions/creating-a-default-community-health-file#creating-a-repository-for-default-files).
For a workflow in `my-org/project`, this reads `.github/labels.yml`
from `my-org/.github`:

```yaml
with:
  defaults: .github/labels.yml
```

Use `owner/repo:path` to select another repository:

```yaml
with:
  defaults: 'my-org/.github-private:.github/labels.yml'
  files: .github/project-labels.yml
```

The first colon separates the repository from the path. If the path contains
a colon, use the full `owner/repo:path` form.

Defaults come from the selected repository's default branch. Omit `files` to
use only shared labels. With neither input, the action reads the local
`.github/labels.yml`. When both are set, a local label with the same name
(including case) overrides only the fields it supplies. A local rename can
replace a shared label by its `from_name`. Other name conflicts are errors.

The action never searches for defaults or falls back if a requested file is
unreadable. For private defaults, supply a `github-token` that can read the
shared configuration and update labels in the workflow repository. Changes in
the shared repository do not trigger this workflow; use a schedule or dispatch
event to pick them up independently of local changes.

Applying the [label configuration below](#yaml-configuration) to a
[fresh repository](samples/original.yml) will:

* Skip `bug` (because same `color` and `description`)
* Skip `documentation` (because same `color` and `description`)
* Update `duplicate` (`color` is different)
* Update `enhancement` (`color` is different, keep current `description`)
* Leave `good first issue` alone (because it matches an `exclude` pattern)
* Leave `help wanted` alone (because it matches an `exclude` pattern)
* Delete `invalid`
* Delete `question`
* Rename `wontfix` to `wontfix_it` and set `color` and `description`

### YAML configuration

In the repository where you want to perform this action, create the YAML file
`.github/labels.yml` (you can also set a [custom filename](#customizing)) that
looks like:

```yaml
- name: "bug"
  color: "#d73a4a"
  description: "Something isn't working"
- name: "documentation"
  color: "#0075ca"
  description: "Improvements or additions to documentation"
- name: "duplicate"
  color: "#cfd8d7"
  description: "This issue or pull request already exists"
- name: "enhancement"
  color: "#a22eef"
- name: "wontfix_it"
  color: "#000000"
  description: "This will not be worked on"
  from_name: "wontfix"
```

* `name`, `color` and `description` are the main [GitHub label fields](https://developer.github.com/v3/issues/labels/#parameters)
* `description` can be omit if your want to keep the current one
* `from_name` allow to rename a label from one currently available on your repository

## Customizing

### inputs

Following inputs can be used as `step.with` keys

| Name          | Type   | Description                                                                                                        |
|---------------|--------|--------------------------------------------------------------------------------------------------------------------|
| `defaults`    | String | Label defaults to inherit: `path` in the owner's `.github` repository, or `owner/repo:path` in another repository. |
| `files`       | List   | Local label files, one per line (default `.github/labels.yml` when `defaults` is unset).                           |
| `skip-delete` | Bool   | If enabled, labels will not be deleted if not found in YAML file. (default `false`)                                |
| `dry-run`     | Bool   | If enabled, changes will not be applied. (default `false`)                                                         |
| `exclude`     | List   | Newline delimited list of labels pattern(s)/matcher to exclude                                                     |

## Contributing

Want to contribute? Awesome! The most basic way to show your support is to star
the project, or to raise issues. You can also support this project by [**becoming a sponsor on GitHub**](https://github.com/sponsors/crazy-max)
or by making a [PayPal donation](https://www.paypal.me/crazyws) to ensure this
journey continues indefinitely!

Thanks again for your support, it is much appreciated! :pray:

## License

MIT. See `LICENSE` for more details.
