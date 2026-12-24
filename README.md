# Get previous tag


[![Continuous Integration](https://github.com/WyriHaximus/github-action-get-previous-tag/actions/workflows/ci.yml/badge.svg)](https://github.com/WyriHaximus/github-action-get-previous-tag/actions/workflows/ci.yml)
[![GitHub release (latest SemVer)](https://img.shields.io/github/v/release/WyriHaximus/github-action-get-previous-tag?logo=github&sort=semver)](https://github.com/WyriHaximus/github-action-get-previous-tag/releases)


GitHub Action that gets the latest tag from Git

![Example output showing this action in action](images/output.png)

## Input

By default, this action will fail if no tag can be found and no `fallback` is provided; when set, the `fallback` tag will be used instead. Keep in mind that when this action is used in a workflow that has no `.git` directory, it will still
fail, and the fallback tag isn't used.

* `fallback`: `1.0.0` — tag to use when no tag can be found
* `pattern`: `v[0-9]*.[0-9]*.[0-9]*` — only consider tags matching this glob pattern, defaults to `*`, see [Pattern](#pattern)
* `workingDirectory`: `another/path/where/a/git/repo/is/checked/out` — look for a tag in a repository checked out in an alternative path
* `skip`: `1` — skip this many of the most recent tags, defaults to `0`. Use `1` to get the tag before the latest one, for example the previous release in a workflow that runs when a tag is pushed. That needs the other tags too, so use `fetch-depth: 0`, or `useLsRemote: true` when no later step needs the commits between the two tags, and a `pattern` that leaves out moved tags such as `v2`, see [Pattern](#pattern). Add `reachableFrom: HEAD` when you also release from older branches, otherwise the tag before `1.0.1` can be `1.2.0`
* `reachableFrom`: `HEAD` — only consider tags reachable from this commit, for example `HEAD` for tags on the checked out branch instead of tags on any branch. This needs the history, so use `fetch-depth: 0`, also with `useLsRemote`; in a shallow clone, tags outside the history that was checked out aren't reachable. For a branch that isn't checked out, use `origin/main` instead of `main`
* `useLsRemote`: `true` — look up the matching tags on the remote with `git ls-remote` and fetch the ones that are missing locally. This action then doesn't need `fetch-depth: 0`, unless you use `reachableFrom`, but later steps might, see [Shallow clones](#shallow-clones). It also sees tags pushed after the checkout step ran. Tags that already exist locally are used as they are. On a self-hosted runner that keeps its workspace between jobs, that includes tags from earlier jobs, even when they were moved or deleted since; `fetch-depth: 0` updates and removes those. Needs Git 2.29 or newer, and for a private repository the credentials `actions/checkout` keeps by default (`persist-credentials: true`)
* `remote`: `origin` — remote to query when `useLsRemote` is enabled

### Pattern

`pattern` is a glob pattern, not a regular expression. It's passed to [`git for-each-ref`](https://git-scm.com/docs/git-for-each-ref)
as `refs/tags/<pattern>`, which matches it like [`fnmatch(3)`](https://man7.org/linux/man-pages/man3/fnmatch.3.html):
`*` matches any number of characters except `/`, `?` matches a single character, and `[0-9]` matches a single character
from a set or range. Because `*` doesn't match `/`, the default `*` doesn't match tags such as `release/1.2.3`. Some examples:

* `v[0-9]*.[0-9]*.[0-9]*` — `v1.2.3`, but also `v1.2.3-beta` and `v1.2.3-rc.1`, because the last `*` matches the rest of the tag
* `v*[0-9].*[0-9].*[0-9]` — like the above, but the tag has to end in a digit, so `v1.2.3` and `v1.2.3-rc.1` but not `v1.2.3-beta`
* `r*` — a monotonically increasing integer such as `r1`, `r2`, `r3`
* `release/*` — tags in a namespace, such as `release/1.2.3`

Many GitHub Actions, this one included, move their major and minor tags (`v2`, `v2.1`) to every new release. Those
tags are created after the full version tag, so with the default `*` this action often returns `v2.1` or `v2`
instead of `v2.1.0`. Use `pattern: 'v[0-9]*.[0-9]*.[0-9]*'` to only consider full versions.

### Shallow clones

In a shallow clone, `useLsRemote` fetches only the tagged commits, not their history. The clone keeps the history it
already has. That is enough to find a tag and for `git diff 1.0 1.1`, but not for steps that need the commits between
tags or branches:

* `git log 1.0..1.1` leaves commits out, without an error
* a later `git fetch` or `git pull` of a branch can stop at a tagged commit, so a merge fails or a range has too many commits

Use `fetch-depth: 0` on `actions/checkout` for those. It's also often faster in a repository with many tags;
`useLsRemote` is fastest with a `pattern` that matches only a few tags.

In a large repository, adding `filter: tree:0` to `fetch-depth: 0` makes the checkout faster. Leave it out when a later
step looks at the files of older commits, such as `git log 1.0..1.1 -- src`, because Git then downloads them bit by bit.

### Which tag is picked

The most recently created tag that matches `pattern`, after skipping `skip` tags. An annotated tag was created when it
was tagged; a lightweight tag counts as created when the commit it points at was committed. Tags created in the same
second are sorted by name in reverse order, so `v2.1.0` comes before `v2.1` and `v2`. It isn't the highest version,
and it isn't limited to the checked out branch unless you set `reachableFrom: HEAD`.

In a workflow that runs when a tag is pushed, use `actions/checkout` `v6.0.2` or newer. Older versions turn the pushed
annotated tag into a lightweight one, so it counts as created when its commit was, and an older tag can come out first.

## Output

* `tag`: `1.2.3` — the tag that was found, or the `fallback` when no tag was found
* `timestamp`: `1788901376` — UNIX epoch timestamp of the author date of the commit the tag points at, or of when the
  action ran when the `fallback` is used

## Example

Find more examples in the [examples directory](./examples/).

The following example works together with the [`WyriHaximus/github-action-next-semvers`](https://github.com/marketplace/actions/next-semvers) and [`WyriHaximus/github-action-create-milestone`](https://github.com/marketplace/actions/create-milestone) actions.
Where it provides the previous tag from that action so it can supply a set of versions for the next action, which creates a new milestone.
(This snippet has been taken from the automatic code generation of [`wyrihaximus/fake-php-version`](https://github.com/wyrihaximus/php-fake-php-version/).)

```yaml
name: Generate
jobs:
  generate:
    steps:
      - uses: actions/checkout@v6
        with:
          fetch-depth: 0 # Required when useLsRemote is false, without it this action won't be able to find any or the correct tags
      - name: 'Get Previous tag'
        id: previoustag
        uses: "WyriHaximus/github-action-get-previous-tag@v2"
        with:
          fallback: 1.0.0 # Optional fallback tag to use when no tag can be found
          #pattern: v[0-9]*.[0-9]*.[0-9]* # Optional glob pattern the tag has to match
          #skip: 1 # Optional number of most recent tags to skip, 1 gives the tag before the latest one
          #reachableFrom: HEAD # Optional: only tags on the checked out branch, needs fetch-depth: 0
          #useLsRemote: true # Optional: query tags from the remote without fetch-depth: 0
          #remote: origin # Optional remote name when useLsRemote is enabled
          #workingDirectory: another/path/where/a/git/repo/is/checked/out # Optional alternative working directory
      - name: 'Get next minor version'
        id: semvers
        uses: "WyriHaximus/github-action-next-semvers@v1"
        with:
          version: ${{ steps.previoustag.outputs.tag }}
      - name: 'Create new milestone'
        id: createmilestone
        uses: "WyriHaximus/github-action-create-milestone@v1"
        with:
          title: ${{ steps.semvers.outputs.patch }}
        env:
          GITHUB_TOKEN: "${{ secrets.GITHUB_TOKEN }}"
```

## License ##

Copyright 2026 [Cees-Jan Kiewiet](http://wyrihaximus.net/)

Permission is hereby granted, free of charge, to any person
obtaining a copy of this software and associated documentation
files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use,
copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following
conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES
OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
OTHER DEALINGS IN THE SOFTWARE.
