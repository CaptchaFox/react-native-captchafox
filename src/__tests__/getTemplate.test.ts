import { runInNewContext } from 'node:vm';
import { getTemplate } from '../getTemplate';

type Page = {
  messages: unknown[];
  render: jest.Mock;
  onLoad: () => Promise<void>;
};

const inlineScript = (html: string) => {
  const match = /<script>([\s\S]*?)<\/script>/.exec(html);
  if (!match?.[1]) {
    throw new Error('The template has no inline script.');
  }

  return match[1];
};

const runPage = (
  html: string,
  render: jest.Mock = jest.fn().mockResolvedValue(undefined)
): Page => {
  const messages: unknown[] = [];
  const context: Record<string, unknown> = {
    ReactNativeWebView: {
      postMessage: (data: string) => messages.push(JSON.parse(data)),
    },
    captchafox: { render },
  };
  context.window = context;
  runInNewContext(inlineScript(html), context);

  return { messages, render, onLoad: context.onLoad as Page['onLoad'] };
};

describe('getTemplate', () => {
  it('renders the widget with the options and posts LOAD', async () => {
    const page = runPage(
      getTemplate({
        sitekey: 'sk_test',
        mode: 'hidden',
        theme: 'dark',
        lang: 'de',
      })
    );

    await page.onLoad();

    expect(page.render).toHaveBeenCalledWith(
      '.captchafox',
      expect.objectContaining({
        sitekey: 'sk_test',
        mode: 'hidden',
        theme: 'dark',
        lang: 'de',
      })
    );
    expect(page.messages).toEqual([{ type: 'LOAD' }]);
  });

  it('leaves out options that are not set', async () => {
    const page = runPage(getTemplate({ sitekey: 'sk_test' }));

    await page.onLoad();

    const options = page.render.mock.calls[0][1];
    expect(Object.keys(options)).not.toContain('mode');
    expect(Object.keys(options)).not.toContain('theme');
    expect(Object.keys(options)).not.toContain('lang');
  });

  it('keeps an option with a closing script tag inside the script', async () => {
    const lang = '</script><script>window.injected = true</script>';
    const html = getTemplate({ sitekey: 'sk_test', lang });

    expect(html.match(/<\/script>/g)).toHaveLength(2);

    const page = runPage(html);
    await page.onLoad();

    expect(page.render.mock.calls[0][1].lang).toBe(lang);
  });

  it('posts a message for each callback of the widget', async () => {
    const page = runPage(getTemplate({ sitekey: 'sk_test' }));
    await page.onLoad();
    const callbacks = page.render.mock.calls[0][1];

    callbacks.onVerify('token');
    callbacks.onError(new Error('failed'));
    callbacks.onError({});
    callbacks.onFail();
    callbacks.onClose();
    callbacks.onExpire();
    callbacks.onChallengeOpen();

    expect(page.messages.slice(1)).toEqual([
      { type: 'VERIFY', token: 'token' },
      { type: 'ERROR', error: 'failed' },
      { type: 'ERROR', error: 'CaptchaFox execution failed' },
      { type: 'FAIL' },
      { type: 'CLOSE' },
      { type: 'EXPIRE' },
      { type: 'OPEN' },
    ]);
  });

  it('posts ERROR when the widget fails to render', async () => {
    const page = runPage(
      getTemplate({ sitekey: 'sk_test' }),
      jest.fn().mockRejectedValue(new Error('invalid sitekey'))
    );

    await page.onLoad();

    expect(page.messages).toEqual([
      { type: 'ERROR', error: 'invalid sitekey' },
    ]);
  });
});
