import { createRef } from 'react';
import { runInNewContext } from 'node:vm';
import TestRenderer, { act } from 'react-test-renderer';
import type { WebViewProps } from 'react-native-webview';
import {
  CaptchaFox,
  type CaptchaFoxProps,
  type CaptchaFoxRef,
} from '../CaptchaFox';

const mockInjectJavaScript = jest.fn();
let mockWebViewProps: WebViewProps;

jest.mock('react-native-webview', () => {
  const { forwardRef, useImperativeHandle } = require('react');
  return {
    WebView: forwardRef((props: WebViewProps, ref: unknown) => {
      useImperativeHandle(ref, () => ({
        injectJavaScript: mockInjectJavaScript,
      }));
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

const render = async (props: Partial<CaptchaFoxProps> = {}) => {
  const ref = createRef<CaptchaFoxRef>();
  const handlers = callbacks();
  await act(async () => {
    TestRenderer.create(
      <CaptchaFox
        ref={ref}
        siteKey="sk_test"
        baseUrl="https://example.com"
        {...handlers}
        {...props}
      />
    );
  });

  return { ref: ref.current!, handlers };
};

const post = (message: unknown) => {
  const data = typeof message === 'string' ? message : JSON.stringify(message);
  act(() => {
    mockWebViewProps.onMessage?.({ nativeEvent: { data } } as never);
  });
};

/** Runs the last injected script in a page whose widget is `captchafox`, and returns what it posted. */
const runInjected = (captchafox?: object) => {
  const messages: unknown[] = [];
  const context: Record<string, unknown> = {
    ReactNativeWebView: {
      postMessage: (data: string) => messages.push(JSON.parse(data)),
    },
    captchafox,
  };
  context.window = context;
  runInNewContext(mockInjectJavaScript.mock.lastCall[0], context);

  return messages;
};

beforeEach(() => {
  mockInjectJavaScript.mockClear();
});

describe('messages of the page', () => {
  it('hands the token of VERIFY to onVerify', async () => {
    const { handlers } = await render();

    post({ type: 'VERIFY', token: 'token' });

    expect(handlers.onVerify).toHaveBeenCalledWith('token');
  });

  it('ignores VERIFY without a token', async () => {
    const { handlers } = await render();

    post({ type: 'VERIFY' });
    post({ type: 'VERIFY', token: '' });

    expect(handlers.onVerify).not.toHaveBeenCalled();
  });

  it('hands the error of ERROR to onError', async () => {
    const { handlers } = await render();

    post({ type: 'ERROR', error: 'failed' });
    post({ type: 'ERROR' });

    expect(handlers.onError.mock.calls).toEqual([
      ['failed'],
      ['CaptchaFox error'],
    ]);
  });

  it.each([
    ['LOAD', 'onLoad'],
    ['CLOSE', 'onClose'],
    ['FAIL', 'onFail'],
    ['EXPIRE', 'onExpire'],
    ['OPEN', 'onChallengeOpen'],
  ] as const)('calls on %s %s', async (type, callback) => {
    const { handlers } = await render();

    post({ type });

    expect(handlers[callback]).toHaveBeenCalledTimes(1);
    for (const [name, handler] of Object.entries(handlers)) {
      if (name !== callback) {
        expect(handler).not.toHaveBeenCalled();
      }
    }
  });
});

describe('execute()', () => {
  it('resolves with the token of VERIFY', async () => {
    const { ref } = await render();

    const token = ref.execute();
    post({ type: 'VERIFY', token: 'token' });

    await expect(token).resolves.toBe('token');
  });

  it('rejects with the error of ERROR', async () => {
    const { ref } = await render();

    const token = ref.execute();
    post({ type: 'ERROR', error: 'failed' });

    await expect(token).rejects.toThrow('failed');
  });

  it('executes the widget', async () => {
    const { ref } = await render();
    const execute = jest.fn().mockResolvedValue('token');

    ref.execute();

    expect(runInjected({ execute })).toEqual([]);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('posts ERROR when the widget is not ready', async () => {
    const { ref } = await render();

    ref.execute();

    expect(runInjected()).toEqual([
      { type: 'ERROR', error: 'CaptchaFox not ready' },
    ]);
  });
});

describe('reset()', () => {
  it('resets the widget', async () => {
    const { ref } = await render();
    const reset = jest.fn();

    ref.reset();

    expect(runInjected({ reset })).toEqual([]);
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('posts ERROR when the widget is not ready', async () => {
    const { ref } = await render();

    ref.reset();

    expect(runInjected()).toEqual([
      { type: 'ERROR', error: 'CaptchaFox not ready' },
    ]);
  });
});
