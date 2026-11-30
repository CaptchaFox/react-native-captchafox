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
        secret: 'abc',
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
    expect(page.messages).toEqual([{ type: 'LOAD', secret: 'abc' }]);
  });

  it('leaves out options that are not set', async () => {
    const page = runPage(getTemplate({ sitekey: 'sk_test', secret: 'abc' }));

    await page.onLoad();

    const options = page.render.mock.calls[0][1];
    expect(Object.keys(options)).not.toContain('mode');
    expect(Object.keys(options)).not.toContain('theme');
    expect(Object.keys(options)).not.toContain('lang');
  });

  it('keeps an option with a closing script tag inside the script', async () => {
    const lang = '</script><script>window.injected = true</script>';
    const html = getTemplate({ sitekey: 'sk_test', lang, secret: 'abc' });

    expect(html.match(/<\/script>/g)).toHaveLength(2);

    const page = runPage(html);
    await page.onLoad();

    expect(page.render.mock.calls[0][1].lang).toBe(lang);
  });

  it('posts every message with the secret', async () => {
    const page = runPage(getTemplate({ sitekey: 'sk_test', secret: 'abc' }));
    await page.onLoad();
    page.render.mock.calls[0][1].onVerify('token');

    expect(page.messages).toEqual([
      { type: 'LOAD', secret: 'abc' },
      { type: 'VERIFY', token: 'token', secret: 'abc' },
    ]);
  });

  it('posts ERROR when the widget fails to render', async () => {
    const page = runPage(
      getTemplate({ sitekey: 'sk_test', secret: 'abc' }),
      jest.fn().mockRejectedValue(new Error('invalid sitekey'))
    );

    await page.onLoad();

    expect(page.messages).toEqual([
      { type: 'ERROR', error: 'invalid sitekey', secret: 'abc' },
    ]);
  });
});
