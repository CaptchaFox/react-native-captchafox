# Development

## Requirements

Node in the version of `.nvmrc`, and Yarn: the repo carries its Yarn release in `.yarn/releases/`, which a global Yarn
or Corepack runs. `yarn` installs the dependencies of the library and of the example app in `example/`, and the Git
hooks of `lefthook.yml`. npm does not work: the repo is a Yarn workspace.

## Build

`yarn prepare` builds the library into `lib/` with react-native-builder-bob.

`example/` is an Expo app that uses the library's source, so changes show without a build. `yarn example start` starts
it; `yarn example android`, `yarn example ios` and `yarn example web` run it on one platform.

## Test

`yarn test` runs the Jest tests with the React Native preset. Needs no device or network.

## Checks

`yarn lint` runs ESLint with Prettier, `yarn lint --fix` fixes what it can; `yarn typecheck` runs TypeScript. Before a
commit, the hooks run ESLint and TypeScript, and commitlint checks that the message follows Conventional Commits.

CI runs the checks, the tests, the build and a web export of the example on pull requests to `main` and on pushes to
other branches.
