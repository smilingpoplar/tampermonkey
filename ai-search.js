// ==UserScript==
// @name         给AI搜索网站添加q查询参数，支持deepseek,智谱glm,kimi,minimax,小米mimo,阿里qwen,字节豆包,腾讯元宝,知乎直答,gemini,grok
// @namespace    http://tampermonkey.net/
// @version      2026.12.6
// @description  从URL中提取q查询参数，填入对话框，提交搜索。deepseek：chat.deepseek.com/?q={query}，智谱glm：chatglm.cn/?q={query}或zchat.z.ai/?q={query}，kimi：www.kimi.com/?q={query}，minimax：agent.minimax.cn/?q={query}，小米mimo：aistudio.xiaomimimo.com/#/c?q={query}，阿里qwen：chat.qwen.ai/?q={query}或www.qianwen.com/?q={query}，字节豆包：www.doubao.com/?q={query}，腾讯元宝：yuanbao.tencent.com/?q={query}，知乎直答：zhida.zhihu.com/?q={query}，gemini：gemini.google.com/?q={query}，grok：grok.com/?q={query}。
// @author       smilingpoplar
// @match        https://chat.deepseek.com/*
// @match        https://chatglm.cn/*
// @match        https://zchat.z.ai/*
// @match        https://www.kimi.com/*
// @match        https://agent.minimax.cn/*
// @match        https://aistudio.xiaomimimo.com/*
// @match        https://chat.qwen.ai/*
// @match        https://www.doubao.com/*
// @match        https://yuanbao.tencent.com/*
// @match        https://zhida.zhihu.com/*
// @match        https://gemini.google.com/*
// @match        https://grok.com/*
// @run-at       document-start
// @license      MIT
// ==/UserScript==

(async () => {
    'use strict';

    const waitForElement = (selector, timeout) =>
        new Promise((resolve, reject) => {
            const elem = document.querySelector(selector);
            if (elem) return resolve(elem);

            let timer;
            if (typeof timeout === 'number' && timeout > 0) {
                timer = setTimeout(() => {
                    observer.disconnect();
                    reject(`在${timeout}ms内，未找到元素：${selector}`);
                }, timeout);
            }
            const observer = new MutationObserver(() => {
                const elem = document.querySelector(selector);
                if (elem) {
                    if (timer) clearTimeout(timer);
                    observer.disconnect();
                    resolve(elem);
                }
            });
            observer.observe(document, { childList: true, subtree: true });
        });
    const delay = (ms) => new Promise(res => setTimeout(res, ms));


    const getQuery = {
        search: () => {
            const url = new URL(window.location.href);
            const q = url.searchParams.get('q');
            if (q) {
                url.searchParams.delete('q');
                window.history.replaceState({}, '', url.toString());
            }
            return q;
        },
        hash: () => {
            const str = location.hash.split('?')[1] ?? '';
            return new URLSearchParams(str).get('q')
        }
    };
    const simulateInput = {
        textContent: (elem, value) => {
            elem.textContent = value;
            elem.dispatchEvent(new InputEvent('input', { bubbles: true }));
        },
        textContentWithData: (elem, value) => {
            elem.textContent = value;
            elem.dispatchEvent(new InputEvent('input', { data: value, bubbles: true }));
        },
        value: (elem, value) => {
            elem.value = value;
            elem.dispatchEvent(new InputEvent('input', { bubbles: true }));
        },
        insertText: (elem, value) => {
            document.execCommand('insertText', false, value);
            elem.dispatchEvent(new InputEvent('input', { bubbles: true }));
        }
    };
    const simulateEnter = {
        keyboard: (event = 'keydown') => (elem) => {
            elem.dispatchEvent(new KeyboardEvent(event, { key: 'Enter', keyCode: 13, bubbles: true }));
        },
        react: (elem) => {
            const getReactProps = el => el[Object.keys(el).find(k => k.startsWith('__reactProps$'))];
            getReactProps(elem)?.onKeyDown?.({
                key: "Enter",
                code: "Enter",
                keyCode: 13,
                which: 13,
                nativeEvent: { isComposing: false },
                preventDefault: () => { },
                stopPropagation: () => { },
            });
        }
    };

    const defaultConfig = {
        getQuery: getQuery.search,
        selector: 'div[contenteditable="true"]',
        simulateInput: simulateInput.textContent,
        simulateEnter: simulateEnter.keyboard()
    };
    const siteConfigs = {
        'chat.deepseek.com': {
            selector: 'textarea'
        },
        'chatglm.cn': {
            selector: 'textarea',
            simulateInput: simulateInput.value
        },
        'zchat.z.ai': {
            selector: 'textarea'
        },
        'www.kimi.com': {
            simulateInput: simulateInput.textContentWithData
        },
        'aistudio.xiaomimimo.com': {
            getQuery: getQuery.hash,
            selector: 'textarea'
        },
        'chat.qwen.ai': {
            selector: 'textarea',
            simulateInput: simulateInput.insertText,
            simulateEnter: async (elem) => {
                for (let i = 0; i < 40; i++) {
                    await delay(300);
                    if (!elem.value.trim()) return;
                    simulateEnter.react(elem);
                }
            }
        },
        'www.doubao.com': {
            simulateInput: simulateInput.insertText
        },
        'zhida.zhihu.com': {
            simulateInput: simulateInput.insertText,
            simulateEnter: simulateEnter.react
        },
        'gemini.google.com': {
            simulateInput: simulateInput.insertText,
            simulateEnter: (elem) => simulateEnter.keyboard()(document.querySelector('rich-textarea'))
        }
    };


    const siteConfig = siteConfigs[window.location.hostname] ?? {};
    const config = { ...defaultConfig, ...siteConfig };
    const query = config.getQuery();
    if (!query) return;

    const editor = await waitForElement(config.selector);
    await delay(500);
    editor.focus();
    await delay(100);
    config.simulateInput(editor, query);
    await delay(100);
    config.simulateEnter(editor);
})();