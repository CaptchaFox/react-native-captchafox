import { createRef } from 'react';
import { runInNewContext } from 'node:vm';
import { Linking, Platform } from 'react-native';
import TestRenderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import type { WebViewProps } from 'react-native-webview';
import {
  CaptchaFox,
  type CaptchaFoxProps,
  type CaptchaFoxRef,
} from '../CaptchaFox';

type Request = Parameters<
  NonNullable<WebViewProps['onShouldStartLoadWithRequest']>
>[0];

const mockInjectJavaScript = jest.fn();
let mockWebViewProps: WebViewProps;
/** How many web views were mounted. */
let mockWebViewMounts = 0;

jest.mock('react-native-webview', () => {
  const { forwardRef, useEffect, useImperativeHandle } = require('react');
  return {
    WebView: forwardRef((props: WebViewProps, ref: unknown) => {
      useImperativeHandle(ref, () => ({
        injectJavaScript: mockInjectJavaScript,
      }));
      useEffect(() => {
        mockWebViewMounts += 1;
      }, []);
      mockWebViewProps = props;
      return null;
    }),
  };
});

const callbacks = () => ({
  onVerify: jest.fn(),
  onError: jest.fn(),
  onLoad: jest.fn(),
  onClose: jest.fn(),
  onFail: jest.fn(),
  onExpire: jest.fn(),
  onChallengeOpen: jest.fn(),
});

const element = (
  ref: React.Ref<CaptchaFoxRef>,
  props: Partial<CaptchaFoxProps>
) => (
  <CaptchaFox
    ref={ref}
    siteKey="sk_test"
    baseUrl="https://example.com"
    {...props}
  />
);

const render = async (props: Partial<CaptchaFoxProps> = {}) => {
  const ref = createRef<CaptchaFoxRef>();
  const handlers = callbacks();
  let renderer: ReactTestRenderer;
  await act(async () => {
    renderer = TestRenderer.create(element(ref, { ...handlers, ...props }));
  });

  const update = async (next: Partial<CaptchaFoxProps>) => {
    await act(async () => {
      renderer.update(element(ref, { ...handlers, ...props, ...next }));
    });
  };

  return { ref: ref.current!, handlers, update };
};

/** Delivers data as the web view does for a message of any frame. */
const receive = (data: string) => {
  act(() => {
    mockWebViewProps.onMessage?.({ nativeEvent: { data } } as never);
  });
};

/** Runs the script of the page the web view shows, with `captchafox` as the widget. */
const runPage = (captchafox: Record<string, unknown> = {}) => {
  const html = (mockWebViewProps.source as { html: string }).html;
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!;
  const window: Record<string, unknown> = {
    ReactNativeWebView: { postMessage: receive },
    captchafox: {
      render: jest.fn().mockResolvedValue(undefined),
      ...captchafox,
    },
  };
  window.window = window;
  runInNewContext(script, window);

  return window;
};

/** Loads the widget in the page and returns the callbacks the page gave it. */
const loadWidget = async (captchafox: Record<string, unknown> = {}) => {
  const window = runPage(captchafox);
  await act(async () => {
    await (window.onLoad as () => Promise<void>)();
  });

  const { render: renderWidget } = window.captchafox as { render: jest.Mock };
  return renderWidget.mock.calls[0][1];
};

/** Runs the last script the component injected into the page. */
const runInjected = (window: Record<string, unknown>) => {
  act(() => {
    runInNewContext(mockInjectJavaScript.mock.lastCall[0], window);
  });
};

/** Reports, as Android does, that a page started in the main frame. */
const loadStart = (url: string) => {
  act(() => {
    mockWebViewProps.onLoadStart?.({ nativeEvent: { url } } as never);
  });
};

const request = (fields: Partial<Request>) =>
  mockWebViewProps.onShouldStartLoadWithRequest!({
    url: 'https://example.com/',
    navigationType: 'other',
    isTopFrame: true,
    ...fields,
  } as Request);

// The preset of React Native mocks Linking.
const openURL = jest.mocked(Linking.openURL);

beforeEach(() => {
  jest.clearAllMocks();
  openURL.mockResolvedValue(undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('messages of the page', () => {
  it('hands the token of onVerify to onVerify', async () => {
    const { handlers } = await render();
    const widget = await loadWidget();

    act(() => widget.onVerify('token'));

    expect(handlers.onVerify).toHaveBeenCalledWith('token');
  });

  it('hands a message of onError to onError', async () => {
    const { handlers } = await render();
    const widget = await loadWidget();

    act(() => widget.onError(new Error('failed')));
    act(() => widget.onError({}));

    expect(handlers.onError.mock.calls).toEqual([
      ['failed'],
      ['CaptchaFox execution failed'],
    ]);
  });

  it('calls onLoad when the widget rendered', async () => {
    const { handlers } = await render();

    await loadWidget();

    expect(handlers.onLoad).toHaveBeenCalledTimes(1);
  });

  it('calls onError when the widget fails to render', async () => {
    const { handlers } = await render();

    await loadWidget({
      render: jest.fn().mockRejectedValue(new Error('invalid sitekey')),
    });

    expect(handlers.onError).toHaveBeenCalledWith('invalid sitekey');
    expect(handlers.onLoad).not.toHaveBeenCalled();
  });

  it.each([
    ['onClose', 'onClose'],
    ['onFail', 'onFail'],
    ['onExpire', 'onExpire'],
    ['onChallengeOpen', 'onChallengeOpen'],
  ] as const)('calls on %s of the widget %s', async (event, callback) => {
    const { handlers } = await render();
    const widget = await loadWidget();
    handlers.onLoad.mockClear();

    act(() => widget[event]());

    expect(handlers[callback]).toHaveBeenCalledTimes(1);
    for (const [name, handler] of Object.entries(handlers)) {
      if (name !== callback) {
        expect(handler).not.toHaveBeenCalled();
      }
    }
  });
});

describe('a message from elsewhere than the page', () => {
  it.each([
    ['without the secret', { type: 'VERIFY', token: 'forged' }],
    [
      'with another secret',
      { type: 'VERIFY', token: 'forged', secret: 'guessed' },
    ],
  ])('hands no token %s', async (_, message) => {
    const { ref, handlers } = await render();
    const token = ref.execute();

    receive(JSON.stringify(message));
    receive(JSON.stringify({ type: 'ERROR', error: 'forged' }));
    receive(JSON.stringify({ type: 'LOAD' }));

    expect(handlers.onVerify).not.toHaveBeenCalled();
    expect(handlers.onError).not.toHaveBeenCalled();
    expect(handlers.onLoad).not.toHaveBeenCalled();

    const widget = await loadWidget();
    act(() => widget.onVerify('token'));
    await expect(token).resolves.toBe('token');
  });

  it('keeps the secret out of the global scope of the page', async () => {
    await render();
    const window = runPage();

    expect(window).not.toHaveProperty('secret');
    expect(window).not.toHaveProperty('post');
    expect(window).not.toHaveProperty('onVerify');
  });

  it('ignores a page message of an unknown form', async () => {
    const { ref, handlers } = await render();
    const secret = /var secret = "([0-9a-f]+)"/.exec(
      (mockWebViewProps.source as { html: string }).html
    )![1];
    const token = ref.execute();

    receive('not json');
    receive('null');
    receive(JSON.stringify({ secret, type: 'TOKEN', token: 'forged' }));
    receive(JSON.stringify({ secret, type: 'VERIFY' }));
    receive(JSON.stringify({ secret, type: 'VERIFY', token: '' }));
    receive(JSON.stringify({ secret, type: 'VERIFY', token: 1 }));

    expect(handlers.onVerify).not.toHaveBeenCalled();
    expect(handlers.onError).not.toHaveBeenCalled();

    receive(JSON.stringify({ secret, type: 'VERIFY', token: 'token' }));
    await expect(token).resolves.toBe('token');
  });

  it('uses a secret of its own in each instance', async () => {
    await render();
    const first = (mockWebViewProps.source as { html: string }).html;
    await render();
    const second = (mockWebViewProps.source as { html: string }).html;

    const secret = /var secret = "([0-9a-f]{32})"/;
    expect(secret.exec(first)![1]).not.toBe(secret.exec(second)![1]);
  });
});

describe('execute()', () => {
  it('resolves with the token of the widget', async () => {
    const { ref } = await render();
    const widget = await loadWidget();

    const token = ref.execute();
    act(() => widget.onVerify('token'));

    await expect(token).resolves.toBe('token');
  });

  it('executes the widget', async () => {
    const { ref } = await render();
    const execute = jest.fn().mockResolvedValue('token');
    const window = runPage({ execute });

    ref.execute();
    runInjected(window);

    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('rejects with the error of the widget', async () => {
    const { ref, handlers } = await render();
    const window = runPage({
      execute: jest.fn().mockRejectedValue(new Error('failed')),
    });

    const token = ref.execute();
    runInjected(window);

    await expect(token).rejects.toThrow('failed');
    expect(handlers.onError).toHaveBeenCalledWith('failed');
  });

  it('rejects when the widget is not ready', async () => {
    const { ref } = await render();
    const window = runPage();
    delete window.captchafox;

    const token = ref.execute();
    runInjected(window);

    await expect(token).rejects.toThrow('CaptchaFox not ready');
  });
});

describe('reset()', () => {
  it('resets the widget', async () => {
    const { ref } = await render();
    const reset = jest.fn();
    const window = runPage({ reset });

    ref.reset();
    runInjected(window);

    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('calls onError when the widget is not ready', async () => {
    const { ref, handlers } = await render();
    const window = runPage();
    delete window.captchafox;

    ref.reset();
    runInjected(window);

    expect(handlers.onError).toHaveBeenCalledWith('CaptchaFox not ready');
  });
});

describe('navigation on iOS', () => {
  it('loads the page and cancels every other navigation of the main frame', async () => {
    await render();

    expect(request({})).toBe(true);
    expect(request({})).toBe(false);
    expect(request({ url: 'https://attacker.example/' })).toBe(false);
    expect(request({ navigationType: 'formsubmit' })).toBe(false);
    expect(openURL).not.toHaveBeenCalled();
  });

  it('loads only the page at baseUrl as the page', async () => {
    await render({ baseUrl: 'https://example.com' });

    expect(request({ url: 'https://attacker.example/' })).toBe(false);
    expect(request({ url: 'https://example.com/other' })).toBe(false);
    expect(request({ url: 'https://example.com/' })).toBe(true);
    expect(request({ url: 'https://example.com/' })).toBe(false);
  });

  it('loads the page at a baseUrl with a path', async () => {
    await render({ baseUrl: 'https://example.com/app/' });

    expect(request({ url: 'https://example.com/app' })).toBe(true);
  });

  it('loads the page at a baseUrl with an uppercase scheme and host', async () => {
    await render({ baseUrl: 'HTTPS://Example.COM/App' });

    expect(request({ url: 'https://example.com/App' })).toBe(true);
  });

  it('loads the page at a baseUrl with the default port', async () => {
    await render({ baseUrl: 'https://example.com:443' });

    expect(request({ url: 'https://example.com/' })).toBe(true);
  });

  it('loads the page at an http baseUrl with the default port', async () => {
    await render({ baseUrl: 'http://example.com:80/app' });

    expect(request({ url: 'http://example.com/app' })).toBe(true);
  });

  it('does not take another port or path as the page', async () => {
    await render({ baseUrl: 'https://example.com/App' });

    expect(request({ url: 'https://example.com:8443/App' })).toBe(false);
    expect(request({ url: 'https://example.com/app' })).toBe(false);
    expect(request({ url: 'http://example.com/App' })).toBe(false);
  });

  it('keeps the page when a page starts', async () => {
    await render();
    const mounts = mockWebViewMounts;

    loadStart('https://example.com/');
    loadStart('https://attacker.example/');

    expect(mockWebViewMounts).toBe(mounts);
  });

  it('loads the page again when its source changes', async () => {
    const { update } = await render();
    request({});

    await update({ theme: 'dark' });

    expect(request({})).toBe(true);
    expect(request({})).toBe(false);
  });

  it('lets frames inside the page navigate', async () => {
    await render();
    request({});

    expect(
      request({ url: 'https://api.captchafox.com/', isTopFrame: false })
    ).toBe(true);
    expect(request({ url: 'about:blank', isTopFrame: false })).toBe(true);
  });

  it('opens a tapped link in the system browser', async () => {
    await render();
    request({});

    expect(
      request({ url: 'https://captchafox.com/', navigationType: 'click' })
    ).toBe(false);
    expect(openURL).toHaveBeenCalledWith('https://captchafox.com/');
  });

  it('opens no link that was not tapped or is not http(s)', async () => {
    await render();
    request({});

    request({ url: 'https://attacker.example/', navigationType: 'other' });
    request({ url: 'tel:+1234', navigationType: 'click' });
    request({ url: 'myapp://callback', navigationType: 'click' });

    expect(openURL).not.toHaveBeenCalled();
  });
});

describe('navigation on Android', () => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android');
  });

  it('cancels every navigation it is asked about and opens none', async () => {
    await render();

    expect(request({})).toBe(false);
    expect(request({ url: 'https://captchafox.com/' })).toBe(false);
    expect(request({ url: 'data:text/html,<p>' })).toBe(false);
    expect(openURL).not.toHaveBeenCalled();
  });

  it('loads the page again when another page starts in the main frame', async () => {
    const { ref } = await render();
    const mounts = mockWebViewMounts;
    loadStart('data:text/html;charset=utf-8;base64,PGh0bWw+');
    const token = ref.execute();

    loadStart('https://attacker.example/');

    expect(mockWebViewMounts).toBe(mounts + 1);
    await expect(token).rejects.toThrow("The widget's page was left.");
  });

  it('keeps the page when it changes its source or navigates within itself', async () => {
    const { update } = await render();
    const mounts = mockWebViewMounts;
    loadStart('data:text/html;charset=utf-8;base64,PGh0bWw+');

    await update({ theme: 'dark' });
    loadStart('data:text/html;charset=utf-8;base64,PGh0bWwgLz4=');
    loadStart('data:text/html;charset=utf-8;base64,PGh0bWwgLz4=#top');

    expect(mockWebViewMounts).toBe(mounts);
  });

  it('takes the first page of a new web view as the page', async () => {
    await render();
    loadStart('data:text/html;charset=utf-8;base64,PGh0bWw+');
    loadStart('https://attacker.example/');
    const mounts = mockWebViewMounts;

    loadStart('about:blank');

    expect(mockWebViewMounts).toBe(mounts);
  });
});

describe('new windows', () => {
  it('opens none in the web view and opens http(s) in the system browser', async () => {
    await render();

    mockWebViewProps.onOpenWindow!({
      nativeEvent: { targetUrl: 'https://captchafox.com/help/troubleshoot' },
    } as never);
    mockWebViewProps.onOpenWindow!({
      nativeEvent: { targetUrl: 'tel:+1234' },
    } as never);

    expect(openURL.mock.calls).toEqual([
      ['https://captchafox.com/help/troubleshoot'],
    ]);
  });

  it('opens no window by script alone', async () => {
    await render();

    expect(mockWebViewProps.javaScriptCanOpenWindowsAutomatically).toBe(false);
  });
});

// A narrower list makes react-native-webview open every other URL with
// Linking.openURL, untapped, before shouldStartLoad is asked.
it('lets every URL reach the decision of the component', async () => {
  await render();

  expect(mockWebViewProps.originWhitelist).toEqual(['*']);
});

it('loads no insecure content into the page', async () => {
  await render();

  expect(mockWebViewProps.mixedContentMode).toBe('never');
});
