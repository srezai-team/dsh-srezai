/**
 * Browser half of dsh-srezai: the row configuration page under
 * Settings → Plugins → dsh-srezai → web-search-srezai.
 *
 * The page only manages the SREZAI_API_KEY credential in the DSH credentials
 * store. Search/fetch defaults live in the profile patch, not in the browser.
 * The page is plain JavaScript (no TS, no JSX, no build step); React comes from
 * the shared browser kernel and the locale service owns the copy.
 *
 * Module id matches package.json's name so the client module loader can attach
 * this browser half to the Loader row declared by cordis.patch.yml.
 */
(function (root, factory) {
  if (root && typeof root.__ModuleLoader__ === 'object' && typeof root.__ModuleLoader__.load === 'function') {
    root.__ModuleLoader__.load({ id: 'dsh-srezai', factory: factory });
    return;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory(require);
  }
})(typeof window !== 'undefined' ? window : globalThis, function (require) {
  'use strict';
  var module = { exports: {} };
  var exports = module.exports;
  var React = require('react');

  var NS = 'dsh-srezai';
  var NAMESPACE = 'web-search-srezai';
  /** `plugins.row.config` key: `<package name>#<row id>` as cordis.patch.yml declares them. */
  var ROW_CONFIG_KEY = NS + '#' + NAMESPACE;
  /** The only credential this page reads or writes. */
  var REF = 'SREZAI_API_KEY';

  var dicts = {
    en: {
      summary: 'srezai web search and page fetch. A SREZAI_API_KEY enables both tools.',
      loading: 'Checking credentials\u2026',
      loadFailed: 'Could not read the credential status. Try reopening this page.',
      readOnly: 'This deployment stores credentials read-only.',
      keyLabel: 'srezai API key',
      keyHint: 'Stored in the DSH credentials store, not in this page. Leave blank to keep the current key.',
      keySet: 'A key is stored for',
      keyUnset: 'No key is stored for',
      envFallback: 'Searches also accept this variable from the launching environment.',
      save: 'Save key',
      saving: 'Saving\u2026',
      saved: 'Key saved. The next search or fetch uses it.',
      empty: 'Enter a key first.',
      saveFailed: 'The key was not saved. Check the credential store and try again.',
      getKey: 'Get a key at srezai.ru',
      billing: 'The plugin is free; srezai bills each search or read API call.',
      refLabel: 'Credential reference',
    },
    ru: {
      summary: 'Веб-поиск и чтение страниц через срезAI. С ключом SREZAI_API_KEY работают оба инструмента.',
      loading: 'Проверяем ключ\u2026',
      loadFailed: 'Не удалось узнать состояние ключа. Попробуйте открыть страницу ещё раз.',
      readOnly: 'В этом развёртывании хранилище ключей доступно только для чтения.',
      keyLabel: 'API-ключ срезAI',
      keyHint: 'Хранится в хранилище ключей DSH, а не на этой странице. Оставьте пустым, чтобы не менять текущий ключ.',
      keySet: 'Ключ сохранён для',
      keyUnset: 'Ключ не сохранён для',
      envFallback: 'Поиск также принимает эту переменную из окружения запуска.',
      save: 'Сохранить ключ',
      saving: 'Сохраняем\u2026',
      saved: 'Ключ сохранён. Следующий поиск или чтение уже использует его.',
      empty: 'Сначала введите ключ.',
      saveFailed: 'Ключ не сохранён. Проверьте хранилище ключей и попробуйте ещё раз.',
      getKey: 'Получить ключ на srezai.ru',
      billing: 'Плагин бесплатный; срезAI списывает кредиты за каждый вызов поиска или чтения.',
      refLabel: 'Ссылка на ключ',
    },
    zh: {
      summary: '通过 srezAI 进行网页搜索和页面读取。配置 SREZAI_API_KEY 后即可使用两个工具。',
      loading: '正在检查凭据\u2026',
      loadFailed: '无法读取凭据状态。请重新打开此页面。',
      readOnly: '此部署的凭据存储为只读。',
      keyLabel: 'srezAI API 密钥',
      keyHint: '保存在 DSH 凭据存储中，而不是本页面上。留空以保留当前密钥。',
      keySet: '已为以下引用保存密钥：',
      keyUnset: '尚未为以下引用保存密钥：',
      envFallback: '搜索也会接受启动环境中的此变量。',
      save: '保存密钥',
      saving: '正在保存\u2026',
      saved: '密钥已保存。下一次搜索或读取将使用它。',
      empty: '请先输入密钥。',
      saveFailed: '密钥未保存。请检查凭据存储后重试。',
      getKey: '在 srezai.ru 获取密钥',
      billing: '插件免费；srezAI 按每次搜索或读取调用计费。',
      refLabel: '凭据引用',
    },
  };

  /* Scoped page styles on the host's theme tokens; injected once. */
  (function injectPageCss() {
    if (typeof document === 'undefined') return;
    var tagId = NS + '/page.css';
    if (document.querySelector('style[data-plugin-css="' + tagId + '"]') !== null) return;
    var css = [
      '.sr-page{display:flex;flex-direction:column;gap:10px;max-width:640px}',
      '.sr-status{color:var(--dsw-alias-label-tertiary);margin:0;font-size:12px;line-height:1.5}',
      '.sr-field{display:flex;flex-direction:column;gap:6px;padding:12px 0;border-top:1px solid var(--dsw-alias-border-l2)}',
      '.sr-label{color:var(--dsw-alias-label-primary);font-size:13px;font-weight:500;line-height:1.5}',
      '.sr-input{border:.5px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-3);height:34px;font:inherit;color:var(--dsw-alias-label-primary);border-radius:8px;padding:0 12px;font-size:13px;line-height:1.5;box-sizing:border-box}',
      '.sr-input:focus-visible{border-color:var(--dsw-alias-brand-primary);outline:none}',
      '.sr-input:disabled{color:var(--dsw-alias-label-tertiary);cursor:default}',
      '.sr-hint{color:var(--dsw-alias-label-tertiary);margin:0;font-size:12px;line-height:1.5}',
      '.sr-actions{border-top:1px solid var(--dsw-alias-border-l2);justify-content:flex-end;align-items:center;gap:8px;padding:12px 0 4px;display:flex}',
      '.sr-btn{appearance:none;font:inherit;cursor:pointer;border:1px solid transparent;border-radius:8px;padding:5px 14px;font-size:13px;line-height:1.5;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-layer-3)}',
      '.sr-btn:disabled{opacity:.4;cursor:default}',
      '.sr-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.sr-error{color:var(--dsw-alias-label-error);margin:0;font-size:12px;line-height:1.5}',
      '.sr-ok{color:var(--dsw-alias-label-secondary);margin:0;font-size:12px;line-height:1.5}',
      '.sr-link{color:var(--dsw-alias-brand-primary);text-decoration:underline}',
      '.sr-ref{font-family:var(--dsw-font-mono,monospace);font-size:12px;color:var(--dsw-alias-label-secondary)}',
    ].join('');
    var tag = document.createElement('style');
    tag.dataset.plugin = NS;
    tag.dataset.pluginCss = tagId;
    tag.textContent = css;
    document.head.appendChild(tag);
  })();

  /** Load the current presence state without ever reading the key value. */
  function readStatus(remote) {
    return remote.credentials.describe([REF]).then(function (response) {
      if (response && response.ok === true) {
        var info = response.value && response.value[REF];
        return { loaded: true, configured: !!(info && info.configured === true), writable: !info || info.writable !== false, failed: false };
      }
      return { loaded: true, configured: false, writable: true, failed: true };
    }, function () {
      return { loaded: true, configured: false, writable: true, failed: true };
    });
  }

  /** The configuration form. Hooks live only in this component, never behind an early return. */
  function SrezaiPage(props) {
    var t = props.t;
    var remote = props.remote;
    var statusState = React.useState({ loaded: false, configured: false, writable: true, failed: false });
    var status = statusState[0];
    var setStatus = statusState[1];
    var valueState = React.useState('');
    var value = valueState[0];
    var setValue = valueState[1];
    var savingState = React.useState(false);
    var saving = savingState[0];
    var setSaving = savingState[1];
    var errorState = React.useState('');
    var error = errorState[0];
    var setError = errorState[1];
    var messageState = React.useState('');
    var message = messageState[0];
    var setMessage = messageState[1];

    React.useEffect(function () {
      var alive = true;
      readStatus(remote).then(function (next) {
        if (alive) setStatus(next);
      });
      return function () { alive = false; };
    }, [remote]);

    function save() {
      var key = value.trim();
      if (!key) {
        setError(t('empty'));
        setMessage('');
        return;
      }
      setSaving(true);
      setError('');
      setMessage('');
      Promise.resolve(remote.credentials.set(REF, key)).then(function (response) {
        if (response && response.ok === false) throw new Error('credential store refused the write');
        setStatus({ loaded: true, configured: true, writable: true, failed: false });
        setValue('');
        setMessage(t('saved'));
      }).catch(function () {
        setError(t('saveFailed'));
      }).then(function () {
        setSaving(false);
      });
    }

    var disabled = !status.writable || saving;
    var canSave = disabled === false && value.trim().length > 0;
    var refId = 'plugin-config-srezai-key';
    var statusText;
    if (!status.loaded) statusText = t('loading');
    else if (status.failed) statusText = t('loadFailed');
    else if (status.configured) statusText = t('keySet') + ' ' + REF + '.';
    else statusText = t('keyUnset') + ' ' + REF + '. ' + t('envFallback');

    return React.createElement(
      'div',
      { className: 'sr-page', 'data-dsh-srezai-page': 'page' },
      !status.writable && status.loaded
        ? React.createElement('p', { className: 'sr-status', role: 'status' }, t('readOnly'))
        : null,
      React.createElement('p', { className: 'sr-status', role: 'status', 'aria-live': 'polite' }, statusText),
      React.createElement(
        'div',
        { className: 'sr-field' },
        React.createElement('label', { className: 'sr-label', htmlFor: refId }, t('keyLabel')),
        React.createElement('input', {
          id: refId,
          className: 'sr-input',
          type: 'password',
          autoComplete: 'new-password',
          spellCheck: false,
          disabled: disabled || !status.loaded,
          placeholder: status.configured ? '\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022' : '',
          value: value,
          onChange: function (event) {
            setValue(event.target.value);
            if (error) setError('');
            if (message) setMessage('');
          },
        }),
        React.createElement('p', { className: 'sr-hint' }, t('keyHint')),
        React.createElement(
          'p',
          { className: 'sr-hint' },
          React.createElement('span', { className: 'sr-ref' }, t('refLabel') + ': ' + REF),
          ' \u00b7 ',
          React.createElement(
            'a',
            { className: 'sr-link', href: 'https://srezai.ru/', target: '_blank', rel: 'noreferrer' },
            t('getKey')
          ),
          ' \u00b7 ',
          React.createElement(
            'a',
            { className: 'sr-link', href: 'https://srezai.ru/pricing', target: '_blank', rel: 'noreferrer' },
            t('billing')
          )
        )
      ),
      error ? React.createElement('p', { className: 'sr-error', role: 'alert' }, error) : null,
      message ? React.createElement('p', { className: 'sr-ok', role: 'status', 'aria-live': 'polite' }, message) : null,
      React.createElement(
        'div',
        { className: 'sr-actions' },
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'sr-btn',
            disabled: !canSave,
            onClick: save,
          },
          t(saving ? 'saving' : 'save')
        )
      )
    );
  }

  /** A row's summary view, and a thin wrapper that closes over the remote service. */
  function createRowConfig(t, remote) {
    return function SrezaiRowConfig(props) {
      if (props.view === 'summary') return React.createElement('span', null, t('summary'));
      return React.createElement(SrezaiPage, { t: t, remote: remote });
    };
  }

  /** Required client services; `remote.credentials` gates the page on the credentials namespace. */
  var inject = ['slots', 'locale', 'remote', 'remote.credentials'];

  /**
   * Register the row configuration page while this bundle's row is active.
   * @param {object} ctx - the browser plugin context.
   */
  function apply(ctx) {
    var locale = ctx.get('locale');
    var remote = ctx.get('remote');
    if (locale === undefined || remote === undefined || remote.credentials === undefined) return;

    ctx.effect(function () {
      return locale.register(NS, dicts);
    }, 'dsh-srezai: page dictionaries');
    // The slot framework receives the same translator through the locale key;
    // closing over it keeps the page inside the locale change without reading
    // any value from the settings context.
    var t = locale.bind(NS);
    var RowConfig = createRowConfig(t, remote);

    ctx.effect(function () {
      return ctx.slots.inject('plugins.row.config', function () {
        return ctx.slots.register(
          {
            name: 'plugins.row.config',
            key: ROW_CONFIG_KEY,
            locale: NS,
          },
          RowConfig
        );
      });
    }, 'dsh-srezai: row configuration page');
  }

  exports.apply = apply;
  exports.inject = inject;
  exports.ROW_CONFIG_KEY = ROW_CONFIG_KEY;
  exports.SREZAI_API_KEY_REF = REF;
  exports.SrezaiPage = SrezaiPage;
  return module.exports;
});
