#!/usr/bin/env bash
# Sourced by the sync steps of release.yml. The checkout kept no credentials, so git gets RELEASE_TOKEN through
# environment config only: nothing is written to .git/config.

# use_release_token_for_git: makes git over https send RELEASE_TOKEN. The header value is derived (base64), so
# GitHub would not mask it by itself: both forms are masked before anything else uses them.
use_release_token_for_git() {
  local encoded value
  encoded=$(printf 'x-access-token:%s' "$RELEASE_TOKEN" | base64 -w0)
  value="AUTHORIZATION: basic $encoded"
  echo "::add-mask::$value"
  echo "::add-mask::$encoded"
  export GIT_CONFIG_COUNT=1
  export GIT_CONFIG_KEY_0="http.https://github.com/.extraheader"
  export GIT_CONFIG_VALUE_0="$value"
}
