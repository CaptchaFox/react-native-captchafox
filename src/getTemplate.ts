import type { WidgetOptions } from '@captchafox/types';

export const getTemplate = ({
  mode,
  lang,
  theme,
  sitekey,
  secret,
}: Pick<WidgetOptions, 'mode' | 'theme' | 'lang' | 'sitekey'> & {
  /** Sent with every message, so that the app takes messages only from this page's script. */
  secret: string;
}) => {
  // Serialise as JSON (drops undefined fields) and escape `<` so a value
  // containing `</script>` cannot terminate the inline script tag.
  const options = JSON.stringify({ sitekey, mode, theme, lang }).replace(
    /</g,
    '\\u003c'
  );

  return `
      <!DOCTYPE html>
      <html>
        <head>
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <link rel="preconnect" href="https://api.captchafox.com">
          <script async defer src="https://cdn.captchafox.com/api.js?render=explicit&onload=onLoad"></script>
          <style>
            .content {
              position: absolute;
              left: 50%;
              top: 50%;
              -webkit-transform: translate(-50%, -50%);
              transform: translate(-50%, -50%);
            }
          </style>
        </head>

        <body style="background-color: transparent;">
          <div class="content captchafox"></div>
          <script>
            (function () {
              // Kept out of the global scope; frames inside the page cannot read this script.
              var secret = ${JSON.stringify(secret)};

              function post(message) {
                message.secret = secret;
                window.ReactNativeWebView.postMessage(JSON.stringify(message));
              }

              function postError(error) {
                var message = typeof error === 'string' ? error : error && error.message;
                post({
                  type: 'ERROR',
                  error: message || 'CaptchaFox execution failed'
                });
              }

              function postNotReady() {
                post({ type: 'ERROR', error: 'CaptchaFox not ready' });
              }

              function onVerify(token) {
                post({ type: 'VERIFY', token: token });
              }

              function onFail() {
                post({ type: 'FAIL' });
              }

              function onClose() {
                post({ type: 'CLOSE' });
              }

              function onExpire() {
                post({ type: 'EXPIRE' });
              }

              function onChallengeOpen() {
                post({ type: 'OPEN' });
              }

              window.onLoad = async function () {
                try {
                  await window.captchafox.render('.captchafox', {
                    ...${options},
                    onFail,
                    onClose,
                    onExpire,
                    onError: postError,
                    onVerify,
                    onChallengeOpen,
                  });
                  post({ type: 'LOAD' });
                } catch (e) {
                  postError(e);
                }
              };

              window.captchafoxExecute = function () {
                if (!window.captchafox) {
                  postNotReady();
                  return;
                }

                window.captchafox.execute().catch(postError);
              };

              window.captchafoxReset = function () {
                if (!window.captchafox) {
                  postNotReady();
                  return;
                }

                window.captchafox.reset();
              };
            })();
          </script>
        </body>
      </html>
    `;
};
