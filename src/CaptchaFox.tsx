import type { WidgetOptions } from '@captchafox/types';
import React, {
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useState,
} from 'react';
import {
  Linking,
  Platform,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {
  WebView,
  type WebViewMessageEvent,
  type WebViewProps,
} from 'react-native-webview';
import { getTemplate } from './getTemplate';

export type CaptchaFoxProps = Omit<WidgetOptions, 'i18n' | 'sitekey'> & {
  /** The sitekey for the widget. */
  siteKey: string;
  /** The URL that is used for the WebView. Must contain the domain set up in the captcha config. */
  baseUrl: string;
  /** Custom styles for the WebView. */
  style?: StyleProp<ViewStyle>;
  /** Custom styles for the WebView container. */
  containerStyle?: StyleProp<ViewStyle>;
  /** Called after the widget has been loaded. */
  onLoad?: () => void;
  /** Called when a challenge is required (hidden). */
  onChallengeOpen?: () => void;
};

export type CaptchaFoxRef = {
  /** Returns captcha token after successful verification. */
  execute: () => Promise<string | null>;
  /** Resets the captcha widget. */
  reset: () => void;
};

type ShouldStartLoadRequest = Parameters<
  NonNullable<WebViewProps['onShouldStartLoadWithRequest']>
>[0];
type OpenWindowEvent = Parameters<NonNullable<WebViewProps['onOpenWindow']>>[0];
type LoadStartEvent = Parameters<NonNullable<WebViewProps['onLoadStart']>>[0];

type PageMessage =
  | { type: 'VERIFY'; token: string }
  | { type: 'ERROR'; error: string }
  | { type: 'LOAD' | 'FAIL' | 'EXPIRE' | 'CLOSE' | 'OPEN' };

// Frames in the web view cannot observe the app's random numbers, so
// Math.random suffices; React Native has no Web Crypto.
const createSecret = () =>
  Array.from({ length: 4 }, () =>
    Math.floor(Math.random() * 2 ** 32)
      .toString(16)
      .padStart(8, '0')
  ).join('');

/**
 * Only the page's own script knows the secret: neither a frame inside the
 * page nor a page the web view navigated to can send a message the app takes.
 */
const readPageMessage = (data: string, secret: string): PageMessage | null => {
  let message: unknown;
  try {
    message = JSON.parse(data);
  } catch {
    return null;
  }

  if (typeof message !== 'object' || message === null) {
    return null;
  }

  const fields = message as Record<string, unknown>;
  if (fields.secret !== secret) {
    return null;
  }

  switch (fields.type) {
    case 'VERIFY': {
      if (typeof fields.token !== 'string' || fields.token === '') {
        return null;
      }

      return { type: 'VERIFY', token: fields.token };
    }
    case 'ERROR': {
      const error =
        typeof fields.error === 'string' && fields.error !== ''
          ? fields.error
          : 'CaptchaFox error';
      return { type: 'ERROR', error };
    }
    case 'LOAD':
    case 'FAIL':
    case 'EXPIRE':
    case 'CLOSE':
    case 'OPEN': {
      return { type: fields.type };
    }
    default: {
      return null;
    }
  }
};

const defaultPorts: Record<string, string> = { http: ':80', https: ':443' };

// WebKit's URL parser lowercases scheme and host, drops the default port and
// gives an empty path `/`, so baseUrl is compared in that form; a trailing
// slash is ignored.
const canonicalUrl = (url: string) => {
  const match = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)(.*)$/i.exec(url);
  if (!match) {
    return url;
  }

  const [, scheme = '', authority = '', rest = ''] = match;
  const lowerScheme = scheme.toLowerCase();
  const hostStart = authority.lastIndexOf('@') + 1;
  let host = authority.slice(hostStart).toLowerCase();
  const defaultPort = defaultPorts[lowerScheme];
  if (defaultPort && host.endsWith(defaultPort)) {
    host = host.slice(0, -defaultPort.length);
  }

  const userInfo = authority.slice(0, hostStart);
  return `${lowerScheme}://${userInfo}${host}${rest.replace(/\/$/, '')}`;
};

const openInBrowser = (url: string) => {
  if (!/^https?:/i.test(url)) {
    return;
  }

  Linking.openURL(url).catch(() => {});
};

export const CaptchaFox = forwardRef<CaptchaFoxRef, CaptchaFoxProps>(
  (
    {
      siteKey,
      mode,
      lang,
      theme,
      baseUrl,
      containerStyle,
      style,
      onVerify,
      onError,
      onClose,
      onFail,
      onLoad,
      onExpire,
      onChallengeOpen,
    },
    ref
  ) => {
    // react-native-webview 14 defaults the WebView generic to `undefined`,
    // which collapses its props to `never`; pass an explicit type argument.
    const webViewRef = React.useRef<WebView<object>>(null);
    const tokenPromiseRef = React.useRef<{
      resolve: (value: string | null) => void;
      reject: (reason?: any) => void;
    } | null>(null);
    const [secret] = useState(createSecret);
    const htmlContent = getTemplate({
      mode,
      lang,
      theme,
      sitekey: siteKey,
      secret,
    });

    // Changes to load the widget's page again in a new web view.
    const [webViewKey, setWebViewKey] = useState(0);
    const isFirstLoadStartRef = React.useRef(true);

    // iOS asks whether to load the page that the source sets; layout effects
    // run before the web view's question reaches JavaScript.
    const expectsPageLoadRef = React.useRef(false);
    useLayoutEffect(() => {
      expectsPageLoadRef.current = true;
    }, [htmlContent, baseUrl]);

    useImperativeHandle(ref, () => ({
      reset: () => {
        webViewRef.current?.injectJavaScript('window.captchafoxReset();');
      },
      execute: () => {
        return new Promise((resolve, reject) => {
          tokenPromiseRef.current = { resolve, reject };
          webViewRef.current?.injectJavaScript('window.captchafoxExecute();');
        });
      },
    }));

    const parseMessage = (event: WebViewMessageEvent) => {
      const message = readPageMessage(event.nativeEvent.data, secret);
      if (!message) {
        return;
      }

      switch (message.type) {
        case 'VERIFY': {
          onVerify?.(message.token);
          tokenPromiseRef.current?.resolve(message.token);
          tokenPromiseRef.current = null;
          break;
        }
        case 'ERROR': {
          onError?.(message.error);
          tokenPromiseRef.current?.reject(new Error(message.error));
          tokenPromiseRef.current = null;
          break;
        }
        case 'LOAD': {
          onLoad?.();
          break;
        }
        case 'CLOSE': {
          onClose?.();
          break;
        }
        case 'FAIL': {
          onFail?.();
          break;
        }
        case 'EXPIRE': {
          onExpire?.();
          break;
        }
        case 'OPEN': {
          onChallengeOpen?.();
          break;
        }
      }
    };

    /** The main frame shows only the widget's page; a link the user tapped opens in the system browser. */
    const shouldStartLoad = (request: ShouldStartLoadRequest) => {
      switch (Platform.OS) {
        case 'ios': {
          if (!request.isTopFrame) {
            // Frames inside the page, such as the widget's.
            return true;
          }

          if (
            expectsPageLoadRef.current &&
            canonicalUrl(request.url) === canonicalUrl(baseUrl)
          ) {
            expectsPageLoadRef.current = false;
            return true;
          }

          if (request.navigationType === 'click') {
            openInBrowser(request.url);
          }
          return false;
        }
        default: {
          // Android asks neither for the page's own load nor for frames with
          // http(s) or about URLs, so every request is for the main frame or
          // for a frame with another scheme, which the page does not use.
          // It tells neither which nor whether the user tapped a link.
          return false;
        }
      }
    };

    /**
     * Android does not ask about every navigation of the main frame, such as
     * a POST or one it lets through when JavaScript does not answer within
     * 250 ms; when another page than the widget's starts, the widget's page
     * loads again in a new web view.
     */
    const loadStart = (event: LoadStartEvent) => {
      if (Platform.OS !== 'android') {
        return;
      }

      // The first page of each web view is the widget's, whatever its URL.
      if (isFirstLoadStartRef.current) {
        isFirstLoadStartRef.current = false;
        return;
      }

      // The widget's page loads from a data: URL, also after a change of
      // its source or a navigation within the page.
      if (/^data:/i.test(event.nativeEvent.url)) {
        return;
      }

      tokenPromiseRef.current?.reject(new Error("The widget's page was left."));
      tokenPromiseRef.current = null;
      isFirstLoadStartRef.current = true;
      setWebViewKey((key) => key + 1);
    };

    // A new window opens only after a tap: windows do not open by script
    // alone while javaScriptCanOpenWindowsAutomatically is false.
    const openWindow = (event: OpenWindowEvent) => {
      openInBrowser(event.nativeEvent.targetUrl);
    };

    return (
      <WebView
        key={webViewKey}
        ref={webViewRef}
        source={{
          html: htmlContent,
          baseUrl,
        }}
        onMessage={parseMessage}
        onShouldStartLoadWithRequest={shouldStartLoad}
        onLoadStart={loadStart}
        onOpenWindow={openWindow}
        javaScriptCanOpenWindowsAutomatically={false}
        javaScriptEnabled={true}
        domStorageEnabled={true}
        // Every URL reaches shouldStartLoad: react-native-webview opens a URL
        // outside this list in the system browser or another app, untapped.
        originWhitelist={['*']}
        style={[styles.webview, style]}
        automaticallyAdjustContentInsets={true}
        mixedContentMode={'never'}
        containerStyle={[styles.container, containerStyle]}
      />
    );
  }
);

const styles = StyleSheet.create({
  container: {
    justifyContent: 'center',
    width: '100%',
  },
  webview: {
    backgroundColor: 'transparent',
  },
});
