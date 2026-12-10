# Rules for coding agents

These rules are for an AI coding agent working in this repository. A person
contributing by hand follows [CONTRIBUTING.md](CONTRIBUTING.md), which says the
same things at more length.

## The clean-room rule comes first

Mochi Maker is written without Live2D's code or documentation
([CLEANROOM.md](CLEANROOM.md)). Whatever the task:

- Do not open, fetch, search for, take apart or copy Live2D's SDK, Cubism Core,
  Framework, sample code, manuals or Editor, in any form, including pages
  about them returned by a web search.
- Do not read any other implementation of the `.moc3`, `.cmo3` or related
  formats, whatever its license.
- What this project knows about the formats is in its own `docs/`, sources and
  tests. If a task needs a fact that is not there, stop and say so to the
  maintainer. Do not go looking for it.
- Do not copy code from another project. A new dependency needs a permissive
  license and an entry in `THIRD_PARTY_NOTICES.md`, and the maintainer's yes.

## Files that never go in

- No model, artwork, sound or font that this project did not generate or that
  is not already in the repository. A model used for a local test stays out of
  commits, screenshots and logs.
- No keys, tokens or passwords, in files, commit messages or pull requests.
- No names of people, private repositories or local paths.

## How a change is made

- Work on a branch and open a pull request. Do not push to `main`.
- Before pushing: `npm run check` passes.
- A change comes with its tests and, for anything a person or an agent uses,
  its documentation.
- The pull request carries the clean-room statement and the commits their
  sign-off, as [CONTRIBUTING.md](CONTRIBUTING.md) describes.
- A release is made only by the maintainer, with the Desktop workflow's `release` box. Do not start it, push a tag, or delete a release.
- Do not skip, disable or loosen a test to make a check pass. If a check fails
  for a reason you cannot explain, say so.
