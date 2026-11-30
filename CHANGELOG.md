# @captchafox/react-native

## 1.1.2

### Patch Changes

- 079c3c5: fix: the web view stays on the widget's page and takes a token only from that page's own script; a tapped link opens in the system browser, and the page loads no insecure content

## 1.1.1

### Patch Changes

- 4e0cf35: fix: call onExpire on token expiry, keep execute() pending until VERIFY/ERROR, and embed widget options as escaped JSON (supports custom theme objects)

## 1.1.0

### Minor Changes

- b2a6cb4: feat: update safe area dependencies

## 1.0.1

### Patch Changes

- eb0282b: fix: remove duplicate verify call in getToken

## 1.0.0

### Major Changes

- a89c092: feat: initial release
