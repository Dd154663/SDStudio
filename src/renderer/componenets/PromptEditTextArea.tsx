import { PromptAutoExpandContext } from './PromptAutoExpand';
import { Scrollbars } from 'react-custom-scrollbars-2';
import * as Hangul from 'hangul-js';
import { createContext,
  DOMElement,
  createRef,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import Denque from 'denque';
import {
  FaBook,
  FaBox,
  FaDatabase,
  FaExpand,
  FaSearch,
  FaTag,
  FaTimes,
  FaUndo,
} from 'react-icons/fa';
import { FaPerson } from 'react-icons/fa6';
import { ActionIcon } from './ActionIcon';
import { FixedSizeList as List } from 'react-window';
import getCaretCoordinates from 'textarea-caret';
import { isMobile, backend, artistLibraryService, sessionService } from '../models';
import { isTextEntryElement } from '../models/keyTargetGuard';
import { holdSceneFieldEdit } from '../models/sceneFieldUndo';
import { offerWeightSpacing } from '../models/promptWeightSpacingFlow';
import { backStackService, useBackLayer } from '../models/BackStackService';
import type { PromptFindEditResult, PromptFindTarget } from '../models/promptFind';
import { promptOffsetToDomPoint } from '../models/promptFindDom';
import { PromptFindBar, usePromptFind } from './PromptFindBar';
import { fitsPromptIconStack } from '../models/promptEditIcons';
import {
  artistNameOfSegment,
  makeArtistLookup,
  promptSegmentAt,
} from '../models/artistTags';
import { highlightPrompt } from '../models/PromptService';
import { WordTag, calcGapMatch } from '../models/Tags';
import { appState } from '../models/AppService';
import { observer } from 'mobx-react-lite';
import {
  adjustPromptWeightAtSelection,
  getPromptCommentAtSelection,
  getPromptWeightAtSelection,
  isPromptCommentToggleKey,
  togglePromptCommentAtSelection,
} from '../models/promptTransforms';
import type { PromptWeightAdjustment } from '../models/promptTransforms';
import {
  clearFocusedPromptEditor,
  disposeFocusedPromptEditor,
  setFocusedPromptEditor,
  type FocusedPromptEditor,
} from '../models/promptEditorFocus';
import {
  autocompleteTagCategory,
  autocompleteWordAt,
  replaceAutocompleteWordAt,
  trimAutocompleteWord,
} from '../models/promptAutocomplete';
import { PROMPT_WEIGHT_OPEN_AT_START_RE } from '../models/promptWeightSyntax';
import Tooltip from './Tooltip';

interface HistoryEntry {
  text: string;
  cursorPos: number[];
  copmositionBuffer: string[];
}

function isMacPlatform() {
  return navigator.platform.toUpperCase().indexOf('MAC') >= 0;
}

class Mutex {
  _queue: any[];
  _locked: boolean;
  constructor() {
    this._queue = [];
    this._locked = false;
  }

  _acquire() {
    return new Promise((resolve) => {
      this._queue.push(resolve);
      if (!this._locked) {
        this._dispatchNext();
      }
    });
  }

  _dispatchNext() {
    if (this._queue.length === 0) {
      this._locked = false;
      return;
    }
    this._locked = true;
    const resolve = this._queue.shift();
    resolve();
  }

  async lock() {
    await this._acquire();
  }

  unlock() {
    this._dispatchNext();
  }

  async runExclusive(callback: () => void | Promise<void>) {
    await this.lock();
    try {
      return await callback();
    } finally {
      this.unlock();
    }
  }
}

const mutex = new Mutex();

const MAX_HISTORY_SIZE = 4096; // 1024 * 4096 bytes = 4 MB

function normalizePromptLineEndings(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

class CursorMemorizeEditor {
  compositionBuffer: string[];
  previousRange: number[] | any;
  curText: string;
  domText: string;
  container: HTMLElement;
  editor: HTMLElement;
  clipboard: HTMLElement;
  highlightPrompt: (
    text: string,
    curWord: string,
    updateAutoComplete: boolean,
  ) => string;
  onUpdated: (text: string) => void;
  onUpArrow: () => void;
  onDownArrow: () => void;
  onEnter: () => void;
  onEsc: () => void;
  autocomplete: boolean;
  historyBuf: any;
  redoBuf: any;
  shuffling: boolean;
  constructor(
    container: HTMLElement,
    editor: HTMLElement,
    clipboard: HTMLElement,
    highlightPrompt: (
      text: string,
      curWord: string,
      updateAutoComplete: boolean,
    ) => string,
    onUpdated: (text: string) => void,
    historBuf: any,
    redoBuf: any,
    onUpArrow: () => void,
    onDownArrow: () => void,
    onEnter: () => void,
    onEsc: () => void,
  ) {
    this.container = container;
    this.compositionBuffer = [];
    this.previousRange = undefined;
    this.curText = '';
    this.domText = '';
    this.editor = editor;
    this.clipboard = clipboard;
    this.highlightPrompt = highlightPrompt;
    this.onUpdated = onUpdated;
    this.historyBuf = historBuf;
    this.redoBuf = redoBuf;
    this.autocomplete = false;
    this.onUpArrow = onUpArrow;
    this.onDownArrow = onDownArrow;
    this.onEnter = onEnter;
    this.onEsc = onEsc;
    this.shuffling = false;
  }

  getCaretPosition() {
    const selection = window.getSelection()!;
    let res = [0, 0];
    const done = [false, false];
    if (selection.rangeCount === 0) return res;
    const range = selection.getRangeAt(0);
    let startContainer = range.startContainer;
    let endContainer = range.endContainer;
    let startOffset = range.startOffset;
    let endOffset = range.endOffset;
    const nodeIterator = document.createNodeIterator(
      this.editor,
      NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
      null,
    );
    let currentNode;
    while ((currentNode = nodeIterator.nextNode())) {
      for (let [i, container, offset] of [
        [0, startContainer, startOffset],
        [1, endContainer, endOffset],
      ]) {
        i = i as number;
        offset = offset as number;
        container = container as Node;
        if (currentNode === container) {
          if (container.nodeType === 3) {
            res[i] += offset;
          } else if ((container as any).tagName !== 'BR') {
            for (let j = 0; j < offset; j++) {
              const child = container.childNodes[j];
              res[i] += (child as any).textContent.length;
              if ((child as any).tagName === 'BR') res[i]++;
            }
          }
          done[i] = true;
        } else {
          if (!done[i]) {
            if (currentNode.nodeType === 3) {
              res[i] += currentNode.textContent!.length;
            }
            if (currentNode.nodeName === 'BR') {
              res[i] += 1;
            }
          }
        }
      }
    }
    return res;
  }

  async setCaretPosition(pos: number[] | any) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const selection = window.getSelection()!;
    const range = document.createRange();
    // 오프셋 → DOM 점 규칙(텍스트 노드 글자 수·<br> 1)은 models/promptFindDom 단일 출처 — 「이 칸에서 찾기」 표시와 같다.
    const startPoint = promptOffsetToDomPoint(this.editor, pos[0]);
    if (startPoint) range.setStart(startPoint.node, startPoint.offset);
    const endPoint = promptOffsetToDomPoint(this.editor, pos[1]);
    if (endPoint) range.setEnd(endPoint.node, endPoint.offset);

    selection.removeAllRanges();
    selection.addRange(range);
    this.previousRange = pos;
    const rect = range.getBoundingClientRect();
    const parentRect = this.container.getBoundingClientRect();
    if (rect.bottom > parentRect.bottom) {
      this.container.scrollTop += rect.bottom - parentRect.bottom;
    }
  }

  updateDOM(text: string, newPos: number, updateAutoComplete: boolean = true) {
    this.domText = text;
    const cur = this.getCurWord(newPos);
    this.editor.innerHTML =
      this.highlightPrompt(text, cur, updateAutoComplete) + '<span></span><br>';
  }

  updateCurText(text: string, push: boolean = true) {
    this.curText = text;
    this.onUpdated(text);
  }

  syncValue(value: string) {
    this.curText = normalizePromptLineEndings(value);
    this.onUpdated(value);
    this.updateDOM(this.curText, 0, false);
  }

  // cursorPos = 기록할 캐럿(편집기에 선택이 없을 때 — 검색 줄에서 바꾸기). 없으면 지금 선택.
  pushHistory(cursorPos?: number[]) {
    if (this.historyBuf.length > MAX_HISTORY_SIZE) {
      this.historyBuf.shift();
    }
    let pos = cursorPos ?? this.getCaretPosition();
    let text = this.curText;
    if (this.compositionBuffer.length > 0) {
      text =
        text.substring(0, pos[0] - 1) +
        Hangul.assemble(this.compositionBuffer) +
        text.substring(pos[0] - 1);
    }
    this.historyBuf.push({
      text,
      cursorPos: cursorPos ?? this.getCaretPosition(),
      compositionBuffer: this.compositionBuffer,
    });
    this.redoBuf.clear();
  }

  /** 편집기에 선택이 있으면 그 오프셋, 없으면 마지막으로 둔 캐럿(없으면 [0, 0]). */
  getSelectionOffsets(): [number, number] {
    const selection = window.getSelection();
    if (
      selection &&
      selection.rangeCount > 0 &&
      this.editor.contains(selection.getRangeAt(0).commonAncestorContainer)
    ) {
      const [s, e] = this.getCaretPosition();
      return [s, e];
    }
    const prev = this.previousRange;
    if (Array.isArray(prev) && prev.length >= 2) return [prev[0], prev[1]];
    return [0, 0];
  }

  /**
   * 「이 칸에서 찾기」 바꾸기(2026-11-22) — 지금 글자로 compute 를 돌려 한 번의 기록으로 적용한다.
   * 순서는 가중치 조절·주석 토글과 같다(조합 중 한글 확정 → 히스토리(바꾸기 전) → 값 → DOM). 포커스는 검색 줄에 그대로
   * 두므로 window 선택을 옮기지 않고(setCaretPosition 을 부르지 않음) 둘 캐럿만 기억한다 — 검색 줄을 닫을 때 그 자리로.
   * 호출부가 mutex 안에서 부른다.
   */
  applyFindEdit(
    compute: (text: string) => PromptFindEditResult | null,
  ): string | null {
    if (this.compositionBuffer.length) this.flushCompositon(this.previousRange);
    const result = compute(this.curText);
    if (!result || result.text === this.curText) return null;
    this.pushHistory([result.caret[0], result.caret[0]]);
    this.compositionBuffer = [];
    this.updateCurText(result.text);
    this.updateDOM(result.text, result.caret[0], false);
    this.previousRange = [result.caret[0], result.caret[1]];
    return result.text;
  }

  async adjustWeight(delta: number) {
    const selection = window.getSelection();
    if (
      !selection ||
      selection.rangeCount === 0 ||
      !this.editor.contains(selection.getRangeAt(0).commonAncestorContainer)
    ) {
      return false;
    }
    const [start, end] = this.getCaretPosition();
    const adjusted = adjustPromptWeightAtSelection(
      this.curText,
      start,
      end,
      delta,
    );
    if (!adjusted) return false;
    this.pushHistory();
    this.compositionBuffer = [];
    this.updateCurText(adjusted.text);
    this.updateDOM(adjusted.text, adjusted.selectionStart, false);
    await this.setCaretPosition([
      adjusted.selectionStart,
      adjusted.selectionEnd,
    ]);
    return true;
  }

  /** 편집기 밖(EmulatedEditTextArea)이 넣어 주는 자동완성 닫기. */
  closeAutoComplete?: () => void;

  /**
   * Ctrl+3 주석 켜기/끄기(2026-11-22) — 고른 범위가 있으면 그 범위 그대로, 없으면 모바일 칩과 같은 커서 구획.
   * 적용 순서는 adjustWeight 와 같다(히스토리 → 값 → DOM → 캐럿). 조합 중이던 한글은 먼저 확정해 잃지 않는다.
   */
  async toggleComment() {
    const selection = window.getSelection();
    if (
      !selection ||
      selection.rangeCount === 0 ||
      !this.editor.contains(selection.getRangeAt(0).commonAncestorContainer)
    ) {
      return false;
    }
    if (this.compositionBuffer.length) this.flushCompositon(this.previousRange);
    const [start, end] = this.getCaretPosition();
    const toggled = togglePromptCommentAtSelection(this.curText, start, end, {
      useSelectedText: true,
    });
    if (!toggled) return false;
    this.pushHistory();
    this.compositionBuffer = [];
    this.updateCurText(toggled.text);
    this.updateDOM(toggled.text, toggled.selectionStart, false);
    await this.setCaretPosition([toggled.selectionStart, toggled.selectionEnd]);
    return true;
  }

  getCurWord(start: number) {
    // 단어 경계(쉼표·줄바꿈·##주석## 경계)와 기본/전체 단어 모드는 promptAutocomplete 단일 출처 — 모바일 편집기와 같은 규칙.
    return autocompleteWordAt(
      this.domText,
      start,
      appState.fullWordAutoComplete,
    );
  }

  setCurWord(word: string) {
    mutex.runExclusive(async () => {
      const [start, end] = this.getCaretPosition();
      // 기본 모드는 커서 왼쪽만, 전체 단어 모드는 커서 오른쪽도 포함해 교체. `##` 두 글자 사이면 아무것도 하지 않음.
      const replaced = replaceAutocompleteWordAt(
        this.domText,
        start,
        word,
        appState.fullWordAutoComplete,
      );
      if (!replaced) return;
      this.updateCurText(replaced.text);
      this.updateDOM(this.curText, replaced.start, false);
      this.compositionBuffer = [];
      await this.setCaretPosition([replaced.caret, replaced.caret]);
    });
  }

  async handleInput(
    inputChar: string,
    collapsed: boolean,
    pos: number[] | undefined = undefined,
  ) {
    this.pushHistory();
    const koreanRegex = /[ㄱ-ㅎ|ㅏ-ㅣ|가-힣]/g;
    const [start, end] = pos ? pos : this.getCaretPosition();
    this.updateCurText(
      this.curText.substring(0, start) + this.curText.substring(end),
      false,
    );
    let newPos = start;
    if (koreanRegex.test(inputChar)) {
      let txtB = Hangul.assemble(this.compositionBuffer);
      if (this.compositionBuffer.length === 0) {
        newPos++;
      }
      this.compositionBuffer.push(inputChar);
      let txt = Hangul.assemble(this.compositionBuffer);
      if (txt.length === 2) {
        this.updateCurText(
          this.curText.substring(0, start - 1) +
            txt[0] +
            this.curText.substring(start - 1),
        );
        let found;
        for (let i = 0; i < this.compositionBuffer.length; i++) {
          if (Hangul.assemble(this.compositionBuffer.slice(0, i)) === txt[0]) {
            found = i;
            break;
          }
        }
        this.compositionBuffer = this.compositionBuffer.slice(found);
        newPos++;
        txt = txt[1];
        this.updateDOM(
          this.curText.substring(0, start) +
            txt +
            this.curText.substring(start),
          newPos,
        );
      } else {
        if (txtB.length === 0) {
          this.updateDOM(
            this.curText.substring(0, start) +
              txt +
              this.curText.substring(start),
            newPos,
          );
        } else {
          this.updateDOM(
            this.curText.substring(0, start - 1) +
              txt +
              this.curText.substring(start - 1),
            newPos,
          );
        }
      }
    } else {
      if (this.compositionBuffer.length) {
        let txt = Hangul.assemble(this.compositionBuffer);
        this.updateCurText(
          this.curText.substring(0, start - 1) +
            txt +
            inputChar +
            this.curText.substring(start - 1),
        );
        this.compositionBuffer = [];
        newPos++;
        this.updateDOM(this.curText, newPos);
      } else {
        this.updateCurText(
          this.curText.substring(0, start) +
            inputChar +
            this.curText.substring(start),
        );
        newPos++;
        this.updateDOM(this.curText, newPos);
      }
    }
    await this.setCaretPosition([newPos, newPos]);
  }

  handleWindowMouseDown(e: any) {
    if (this.compositionBuffer.length) this.flushCompositon(this.previousRange);
  }

  handleMouseDown(e: any) {
    // const pos = this.getCaretPosition();
    // this.setCaretPosition(pos);
  }

  flushCompositon(prev: number[]) {
    if (!prev) return false;
    const [start, end] = prev;
    if (this.compositionBuffer.length) {
      let txt = Hangul.assemble(this.compositionBuffer);
      this.updateCurText(
        this.curText.substring(0, start - 1) +
          txt +
          this.curText.substring(start - 1),
      );
      this.compositionBuffer = [];
      return true;
    }
    return false;
  }

  async handleKeyDown(e: any) {
    // Ctrl+3 주석 토글 — 이벤트는 여기서 바로(동기) 소비해 전역 단축키(탭 3)·브라우저 기본 동작과 겹치지 않게 한다.
    if (isPromptCommentToggleKey(e)) {
      e.preventDefault?.();
      e.stopPropagation?.();
      this.closeAutoComplete?.();
      await mutex.runExclusive(async () => {
        await this.toggleComment();
      });
      return;
    }
    await mutex.runExclusive(async () => {
      const koreanRegex = /[ㄱ-ㅎ|ㅏ-ㅣ|가-힣]/g;
      const selection = window.getSelection()!;
      const range = selection.getRangeAt(0);
      const [start, end] = this.getCaretPosition();
      const collapsed = range.collapsed;
      if (
        e.ctrlKey &&
        (e.key === 'ArrowUp' || e.key === 'ArrowDown')
      ) {
        e.preventDefault();
        await this.adjustWeight(e.key === 'ArrowUp' ? 0.05 : -0.05);
        return;
      }
      if (koreanRegex.test(e.key || '')) {
        e.preventDefault();
        this.shuffling = true;
        this.editor.blur();
        this.shuffling = false;
        await this.handleInput(e.key || '', collapsed, [start, end]);
        return;
      }
      if (this.autocomplete && !e.shiftKey) {
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          this.onUpArrow();
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          this.onDownArrow();
          return;
        }
      }
      if (
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        (e.key === 'a' && (e.metaKey || e.ctrlKey))
      ) {
        this.flushCompositon(this.previousRange);
        return;
      }
      if (e.key === 'c' && (e.metaKey || e.ctrlKey)) {
        this.flushCompositon(this.previousRange);
        return;
      }
      if (e.key === 'x' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        this.pushHistory();
        await navigator.clipboard.writeText(this.curText.substring(start, end));
        this.updateCurText(
          this.curText.substring(0, start) + this.curText.substring(end),
        );
        this.updateDOM(this.curText, start);
        await this.setCaretPosition([start, start]);
        return;
      }
      if ((e.key === 'z' || e.key === 'Z') && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        if (e.shiftKey) {
          if (this.redoBuf.length > 0) {
            const entry = this.redoBuf.pop()!;
            this.compositionBuffer = [];
            this.historyBuf.push(entry);
            this.updateCurText(entry.text, false);
            this.updateDOM(this.curText, entry.cursorPos, false);
            await this.setCaretPosition(entry.cursorPos);
          }
        } else {
          if (this.historyBuf.length > 0) {
            const entry = this.historyBuf.pop()!;
            this.compositionBuffer = [];
            this.redoBuf.push(entry);
            this.updateCurText(entry.text, false);
            this.updateDOM(this.curText, entry.cursorPos, false);
            await this.setCaretPosition(entry.cursorPos);
          }
        }
        return;
      }
      if (e.key === 'y' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        if (this.redoBuf.length > 0) {
          const entry = this.redoBuf.pop()!;
          this.compositionBuffer = [];
          this.historyBuf.push(entry);
          this.updateCurText(entry.text, false);
          this.updateDOM(this.curText, entry.cursorPos, false);
          await this.setCaretPosition(entry.cursorPos);
        }
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (this.autocomplete) {
          this.onEnter();
          return;
        }
        let cursor = start;
        this.pushHistory();
        if (!range.collapsed) {
          this.updateCurText(
            this.curText.substring(0, start) + this.curText.substring(end),
            false,
          );
        } else {
          if (this.flushCompositon(this.previousRange)) {
            cursor++;
          }
        }
        this.updateCurText(
          this.curText.substring(0, cursor) +
            '\n' +
            this.curText.substring(cursor),
        );
        this.updateDOM(this.curText, start + 1, false);
        await this.setCaretPosition([start + 1, start + 1]);
        return;
      }
      if (e.key === 'Delete') {
        e.preventDefault();
        let newPos = start;
        if (range.collapsed) {
          if (start !== this.curText.length) {
            this.pushHistory();
            this.flushCompositon(this.previousRange);
            this.updateCurText(
              this.curText.substring(0, start) +
                this.curText.substring(start + 1),
            );
            this.updateDOM(this.curText, newPos);
          }
        } else {
          this.pushHistory();
          if (this.compositionBuffer.length) {
            this.compositionBuffer = [];
          }
          this.updateCurText(
            this.curText.substring(0, start) + this.curText.substring(end),
          );
          this.updateDOM(this.curText, newPos);
        }
        await this.setCaretPosition([newPos, newPos]);
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        let newPos = start;
        if (range.collapsed) {
          let delAmount = 1;
          const massDel = e.shiftKey || e.metaKey;
          if (massDel) {
            let i = start - 2;
            const blanks = ' \t\n\u200B';
            if (!blanks.includes(this.curText[start - 1])) {
              while (i >= 0 && !blanks.includes(this.curText[i])) {
                i--;
                delAmount++;
              }
            }
          }
          if (start !== 0) {
            this.pushHistory();
            if (this.compositionBuffer.length) {
              if (!massDel) {
                this.compositionBuffer.pop();
                const txt = Hangul.assemble(this.compositionBuffer);
                if (txt === '') {
                  newPos--;
                  this.updateDOM(this.curText, newPos);
                } else {
                  this.updateDOM(
                    this.curText.substring(0, start - 1) +
                      txt +
                      this.curText.substring(start - 1),
                    newPos,
                  );
                }
              } else {
                newPos -= delAmount;
                this.compositionBuffer = [];
                this.updateCurText(
                  this.curText.substring(0, start - delAmount) +
                    this.curText.substring(start - 1),
                );
                this.updateDOM(this.curText, newPos);
              }
            } else {
              newPos -= delAmount;
              this.updateCurText(
                this.curText.substring(0, start - delAmount) +
                  this.curText.substring(start),
              );
              this.updateDOM(this.curText, newPos);
            }
          }
        } else {
          this.pushHistory();
          if (this.compositionBuffer.length) {
            this.compositionBuffer = [];
          }
          this.updateCurText(
            this.curText.substring(0, start) + this.curText.substring(end),
          );
          this.updateDOM(this.curText, newPos);
        }
        await this.setCaretPosition([newPos, newPos]);
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        if (this.autocomplete) {
          e.stopPropagation();
          this.onEsc();
        } else {
          this.flushCompositon(this.previousRange);
        }
        return;
      }
    });
  }

  async handleBeforeInput(e: any) {
    e.preventDefault();
    await mutex.runExclusive(async () => {
      // 우클릭 메뉴의 "잘라내기"(webContents.cut)는 beforeinput(deleteByCut)으로 들어온다.
      // 네이티브 cut 이 클립보드 복사는 이미 수행하므로, 여기선 선택 영역 삭제만 처리한다.
      // (이 처리가 없으면 복사만 되고 삭제가 안 돼 "복사처럼" 동작했음)
      if (e.inputType === 'deleteByCut') {
        const [start, end] = this.getCaretPosition();
        if (start === end) return;
        this.pushHistory();
        this.updateCurText(
          this.curText.substring(0, start) + this.curText.substring(end),
        );
        this.updateDOM(this.curText, start);
        await this.setCaretPosition([start, start]);
        return;
      }
      const koreanRegex = /[ㄱ-ㅎ|ㅏ-ㅣ|가-힣]/g;
      if (koreanRegex.test(e.data || '')) return;
      if (!e.data) return;
      await this.handleInput(e.data || '', false);
    });
  }

  async handleCompositionUpdate(e: any) {
    e.preventDefault();
    await mutex.runExclusive(async () => {
      if (!e.data) return;
      const selection = window.getSelection()!;
      const range = selection.getRangeAt(0);
      const [start, end] = this.getCaretPosition();
      const collapsed = range.collapsed;
      this.shuffling = true;
      this.clipboard.focus();
      this.shuffling = false;
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await this.handleInput(e.data || '', collapsed, [start, end]);
    });
  }

  async handlePaste(e: ClipboardEvent) {
    e.preventDefault();
    if (!e.clipboardData) return;
    // Keep the stored text and the highlighted DOM on the same line endings.
    const text = normalizePromptLineEndings(e.clipboardData.getData('text/plain'));
    await mutex.runExclusive(async () => {
      this.pushHistory();
      const [start, end] = this.getCaretPosition();
      let cursor = start;
      if (this.flushCompositon(this.previousRange)) {
        cursor++;
      }
      this.updateCurText(
        this.curText.substring(0, cursor) + text + this.curText.substring(end),
      );
      this.updateDOM(this.curText, cursor + text.length, false);
      await this.setCaretPosition([cursor + text.length, cursor + text.length]);
    });
  }
}

const PromptAutoComplete = ({
  tags,
  curWord,
  clientX,
  clientY,
  selectedTag,
  onSelectTag,
}: {
  tags: WordTag[];
  curWord: string;
  clientX: number;
  clientY: number;
  selectedTag: number;
  onSelectTag: (idx: number) => void;
}) => {
  const [posX, setPosX] = useState(0);
  const [posY, setPosY] = useState(0);
  const [matchMasks, setMatchMasks] = useState<any[][]>([]);
  const tagsRef = useRef<any[]>([]);
  const listRef = createRef<any>();
  const categoryIcon = (category: number) => {
    if (category === 0) return <FaTag />;
    if (category === 1) return <ActionIcon id="artist" />;
    if (category === 3) return <FaBook />;
    if (category === 4) return <FaPerson />;
    if (category === 5) return <FaDatabase />;
    return <FaBox />;
  };
  useEffect(() => {
    // 팝업 높이(아래 style/List 의 200px 과 동일해야 함)와 캐럿과의 간격.
    const POPUP_HEIGHT = 200;
    const GAP = 22;
    const reposition = () => {
      setPosX(clientX);
      // visualViewport 는 모바일 소프트 키보드가 올라오면 그만큼 줄어든다.
      // 이를 이용해 팝업이 키보드(또는 화면 하단)에 가리는지 판단한다.
      const vv = window.visualViewport;
      const visibleTop = vv ? vv.offsetTop : 0;
      const visibleBottom = visibleTop + (vv ? vv.height : window.innerHeight);
      let y = clientY + GAP;
      if (y + POPUP_HEIGHT > visibleBottom) {
        // 아래로 펼치면 잘리는 경우 캐럿 위로 뒤집는다.
        const above = clientY - GAP - POPUP_HEIGHT;
        y =
          above >= visibleTop
            ? above
            : Math.max(visibleTop, visibleBottom - POPUP_HEIGHT);
      }
      setPosY(y);
    };
    reposition();
    // 팝업이 떠 있는 동안 키보드가 나타나거나 뷰포트가 스크롤되면 위치를 다시 계산.
    const vv = window.visualViewport;
    vv?.addEventListener('resize', reposition);
    vv?.addEventListener('scroll', reposition);
    return () => {
      vv?.removeEventListener('resize', reposition);
      vv?.removeEventListener('scroll', reposition);
    };
  }, [clientX, clientY]);
  useEffect(() => {
    setMatchMasks(tags.map((tag) => calcGapMatch(curWord, tag.word).path));
  }, [tags, curWord]);
  useEffect(() => {
    if (listRef.current) listRef.current.scrollToItem(selectedTag, 'smart');
  }, [listRef, selectedTag, tagsRef.current.length]);
  const processWord = (word: string, mask: number[]) => {
    const sections = [];
    let currentSection = { text: '', bold: false };

    for (let i = 0; i < word.length; i++) {
      const char = word[i];
      const isBold = mask && mask.includes(i);

      if (isBold !== currentSection.bold) {
        if (currentSection.text) {
          sections.push(currentSection);
        }
        currentSection = { text: char, bold: isBold };
      } else {
        currentSection.text += char;
      }
    }

    if (currentSection.text) {
      sections.push(currentSection);
    }

    return sections;
  };

  const formatCount = (count: number) => {
    if (count > 1000) {
      return (count / 1000).toFixed(1) + 'k';
    }
    return count;
  };

  const renderRow = ({ index, style }: { index: number; style: any }) => {
    return (
      <div
        ref={tagsRef.current[index]}
        className={
          'hover:bg-[var(--c-hover)] cursor-pointer ' +
          (index === selectedTag
            ? 'flex items-center p-1 bg-black/10 dark:bg-white/15'
            : 'flex items-center p-1')
        }
        style={style}
        key={index}
        onMouseDown={() => onSelectTag(index)}
      >
        <span className="text-muted mr-1 flex-none">
          {tags[index].word.startsWith('<') ? (
            <ActionIcon id="piece-editor" />
          ) : (
            categoryIcon(tags[index].category)
          )}
        </span>
        <div className="flex-1 truncate h-full">
          {matchMasks.length
            ? processWord(tags[index].word, matchMasks[index]).map(
                (section, idx2) => (
                  <span key={idx2} className={section.bold ? 'font-bold' : ''}>
                    {section.text}
                  </span>
                ),
              )
            : tags[index].word}
          {tags[index].redirect.trim() !== 'null' && (
            <span className="text-faint">→{tags[index].redirect}</span>
          )}
        </div>
        {!tags[index].word.startsWith('<') && (
          <div className="flex-none text-right">
            {formatCount(tags[index].freq)}
          </div>
        )}
      </div>
    );
  };
  return (
    <div
      onMouseDown={(e) => {
        e.stopPropagation();
      }}
      className="fixed bg-[var(--c-zone)] border line-color rounded-lg shadow-lg z-[var(--z-prompt-popup)] text-default"
      style={{
        display:
          tags.length > 0 && (clientX !== 0 || clientY !== 0)
            ? 'block'
            : 'none',
        width: '90vw',
        maxWidth: '400px',
        height: '200px',
        left: isMobile ? '5vw' : posX,
        top: posY,
      }}
    >
      <List
        ref={listRef}
        className="always-show-scroll"
        height={200}
        itemCount={tags.length}
        itemSize={31}
        /*
        // @ts-ignore */
        overscanRowCount={16}
      >
        {renderRow}
      </List>
    </div>
  );
};

interface PromptEditTextAreaProps {
  value: string;
  whiteBg?: boolean;
  delegate?: React.ReactNode;
  innerRef?: any;
  disabled?: boolean;
  lineHighlight?: boolean;
  onChange: (value: string) => void;
  // 인라인 뿌리(div)에 덧붙일 클래스 — 호스트가 flex 열 안에서 높이를 주고 싶을 때(`flex-1 min-h-0`).
  // 전체화면(fixed) 때는 흐름 밖이라 영향 없음(2026-11-15 프롬프트 칸 최소·최대 줄 수).
  className?: string;
}

function useLatest(value: any) {
  const ref = useRef(value);

  useEffect(() => {
    ref.current = value;
  }, [value]);

  return ref;
}

function replaceMiddleWord(str: string, newWord: string) {
  // 가중치 접두어/접미어 보존: (숫자)::내용:: — 숫자 표기(.6:: 포함)는 promptWeightSyntax 단일 출처.
  // 가중치 묶음(1.5::a, b::)의 마지막 태그처럼 닫는 :: 만 있는 구획도 보존한다(2026-10-02).
  const wpMatch = str.match(PROMPT_WEIGHT_OPEN_AT_START_RE);
  const weightPrefix = wpMatch ? wpMatch[0] : '';
  const afterPrefix = str.substring(weightPrefix.length);
  const hasSuffix = afterPrefix.endsWith('::');
  const inner = hasSuffix ? afterPrefix.slice(0, -2) : afterPrefix;
  // 괄호 보존: {[내용]}
  const leftMatch = inner.match(/^[{\[]*\s*(?:artist\s*:\s*)?/i);
  const trimmedLeft = leftMatch ? leftMatch[0] : '';
  const rightMatch = inner.match(/[}\]]*$/);
  const trimmedRight = rightMatch ? rightMatch[0] : '';
  return weightPrefix + trimmedLeft + newWord + trimmedRight + (hasSuffix ? '::' : '');
}

interface EditTextAreaProps {
  value: string;
  disabled?: boolean;
  highlight: (
    text: string,
    curWord: string,
    updateAutoComplete: boolean,
  ) => string;
  onUpdated: (text: string) => void;
  history: Denque<HistoryEntry>;
  redo: Denque<HistoryEntry>;
  onUpArrow: () => void;
  onDownArrow: () => void;
  onEnter: () => void;
  onEsc: () => void;
  onFocus: () => void;
  onBlur: () => void;
  closeAutoComplete: () => void;
  /** 찾기 모드를 편집기 밖에서 끝냈을 때 「칸을 떠났는가」 다시 확인(모바일 칩 — 가중치 공백 확인 등). */
  onExternalLeave?: () => void;
  /** PC 편집기: 오른쪽 아이콘 띠를 비우지 않는다(아이콘이 칸 밖 자리에 있을 때 — PromptIconHostContext). */
  noIconBand?: boolean;
}

interface EditTextAreaRef {
  onCloseAutoComplete: () => void;
  onOpenAutoComplete: () => void;
  setCurWord: (word: string) => void;
  getCaretCoords(): Promise<number[]>;
  /** 커서가 놓인 쉼표 구획(장식 포함 원문). 커서를 모르면 빈 문자열. */
  getCaretSegment(): string;
  /** 커서 구획의 가중치를 delta 만큼 조절(PC 휠·모바일 키보드 위 칩 공통). */
  adjustWeight(delta: number): void;
  undo(): void;
  /** 「이 칸에서 찾기·바꾸기」 손잡이(같은 인스턴스 동안 같은 객체). */
  getFindTarget(): PromptFindTarget;
}

const EmulatedEditTextArea = observer(
  forwardRef<EditTextAreaRef, EditTextAreaProps>(
    (
      {
        value,
        disabled,
        highlight,
        onUpdated,
        history,
        redo,
        onUpArrow,
        onDownArrow,
        onEnter,
        onEsc,
        closeAutoComplete,
        noIconBand,
      }: EditTextAreaProps,
      ref: any,
    ) => {
      const editorRef = useRef<any>(null);
      const containerRef = useRef<any>(null);
      const clipboardRef = useRef<any>(null);
      const editorModelRef = useRef<any>(null);
      const disabledRef = useLatest(disabled);
      // 「이 칸에서 찾기」 손잡이 — 인스턴스 동안 같은 객체(검색 줄 훅의 의존성).
      const findTargetRef = useRef<PromptFindTarget | null>(null);
      if (!findTargetRef.current) {
        findTargetRef.current = {
          getText: () => editorModelRef.current?.curText ?? '',
          getSelection: () =>
            editorModelRef.current?.getSelectionOffsets() ?? [0, 0],
          isReadOnly: () => !!disabledRef.current,
          applyFindEdit: async (compute) => {
            const m = editorModelRef.current as CursorMemorizeEditor | null;
            if (!m || disabledRef.current) return null;
            let res: string | null = null;
            await mutex.runExclusive(async () => {
              res = m.applyFindEdit(compute);
            });
            return res;
          },
          getHighlightRoot: () => editorRef.current,
          getScrollContainer: () => containerRef.current,
          focusAt: (start, end) => {
            const m = editorModelRef.current as CursorMemorizeEditor | null;
            if (!m) return;
            mutex.runExclusive(async () => {
              if (!disabledRef.current) m.editor.focus();
              await m.setCaretPosition([start, end]);
            });
          },
        };
      }

      useEffect(() => {
        if (!editorRef.current) return;
        const editor = new CursorMemorizeEditor(
          containerRef.current,
          editorRef.current,
          clipboardRef.current,
          highlight,
          onUpdated,
          history,
          redo,
          onUpArrow,
          onDownArrow,
          onEnter,
          onEsc,
        );
        editorModelRef.current = editor;
        editor.closeAutoComplete = closeAutoComplete;
        editor.syncValue(value);
        const handleKeyDown = (e: any) => editor.handleKeyDown(e);
        editorRef.current.addEventListener('keydown', handleKeyDown);
        const handleBeforeInput = (e: any) => editor.handleBeforeInput(e);
        editorRef.current.addEventListener('beforeinput', handleBeforeInput);
        const handleCompositionUpdate = (e: any) =>
          editor.handleCompositionUpdate(e);
        if (!isMacPlatform()) {
          editorRef.current.addEventListener(
            'compositionupdate',
            handleCompositionUpdate,
          );
        }
        const handlePaste = (e: ClipboardEvent) => editor.handlePaste(e);
        editorRef.current.addEventListener('paste', handlePaste);
        const handleWheel = (e: WheelEvent) => {
          if (!e.ctrlKey || e.deltaY === 0) return;
          e.preventDefault();
          closeAutoComplete();
          mutex.runExclusive(async () => {
            await editor.adjustWeight(e.deltaY < 0 ? 0.05 : -0.05);
          });
        };
        editorRef.current.addEventListener('wheel', handleWheel, {
          passive: false,
        });
        const handleWindowMouseDown = (e: any) => {
          closeAutoComplete();
          editor.handleWindowMouseDown(e);
        };
        window.addEventListener('mousedown', handleWindowMouseDown);
        const handleMouseDown = (e: any) => editor.handleMouseDown(e);
        editorRef.current.addEventListener('mousedown', handleMouseDown);
        return () => {
          window.removeEventListener('mousedown', handleWindowMouseDown);
          if (editorRef.current === null) return;
          editorRef.current.removeEventListener('keydown', handleKeyDown);
          editorRef.current.removeEventListener(
            'beforeinput',
            handleBeforeInput,
          );
          if (!isMacPlatform()) {
            editorRef.current.removeEventListener(
              'compositionupdate',
              handleCompositionUpdate,
            );
          }
          editorRef.current.removeEventListener('paste', handlePaste);
          editorRef.current.removeEventListener('wheel', handleWheel);
          editorRef.current.removeEventListener('mousedown', handleMouseDown);
        };
      }, []);

      useImperativeHandle(ref, () => ({
        onCloseAutoComplete: () => {
          editorModelRef.current.autocomplete = false;
        },
        onOpenAutoComplete: () => {
          editorModelRef.current.autocomplete = true;
        },
        setCurWord: (word: string) => {
          editorModelRef.current.setCurWord(word);
        },
        getCaretCoords: async () => {
          let selection = window.getSelection()!;
          if (selection.rangeCount === 0) return;
          let range = selection.getRangeAt(0);
          let rect = range.getBoundingClientRect();
          if (rect.right === 0 && rect.top === 0) {
            await new Promise((resolve) => requestAnimationFrame(resolve));
            selection = window.getSelection()!;
            range = selection.getRangeAt(0);
            rect = range.getBoundingClientRect();
          }
          return [rect.right, rect.top];
        },
        adjustWeight: (delta: number) => {
          editorModelRef.current?.adjustWeight(delta);
        },
        getCaretSegment: () => {
          const m = editorModelRef.current;
          if (!m) return '';
          const pos = m.getCaretPosition()[0] ?? 0;
          return promptSegmentAt(m.curText ?? '', pos);
        },
        undo() {
          editorModelRef.current.handleKeyDown({ key: 'z', metaKey: true });
        },
        getFindTarget: () => findTargetRef.current!,
      }));

      useEffect(() => {
        if (!editorRef.current) return;
        if (normalizePromptLineEndings(value) !== editorModelRef.current.curText) {
          editorModelRef.current.syncValue(value);
        }
      }, [value]);

      return (
        <>
          <div ref={containerRef} className="overflow-auto h-full">
            <div
              // 가로 도구 줄은 측정한 폭, 세로는 한 칸, 칸 밖 도구는 여백 없음.
              className="w-full min-h-full focus:outline-0 whitespace-pre-wrap align-middle"
              style={noIconBand ? undefined : { paddingRight: 'var(--prompt-tools-width, calc(1em + 0.5rem))' }}
              ref={editorRef}
              contentEditable={disabled ? 'false' : 'true'}
            ></div>
          </div>
          <textarea
            className="absolute top-0 left-0 opacity-0 w-0 h-0"
            disabled={disabled}
            ref={clipboardRef}
            value=""
            onChange={(e) => {
              e.target.value = '';
            }}
          ></textarea>
        </>
      );
    },
  ),
);

const NativeEditTextArea = observer(
  forwardRef(
    (
      {
        value,
        disabled,
        highlight,
        onUpdated,
        history,
        redo,
        onUpArrow,
        onDownArrow,
        onEnter,
        onEsc,
        closeAutoComplete,
        onFocus,
        onBlur,
        onExternalLeave,
      }: EditTextAreaProps,
      ref,
    ) => {
      const textareaRef = useRef<any>(null);
      const highlightRef = useRef<any>(null);
      const containerRef = useRef<any>(null);
      const scrollRef = useRef<HTMLDivElement | null>(null);
      const disabledRef = useLatest(disabled);
      const leaveRef = useLatest(onExternalLeave);
      const isAutoComplete = useRef(false);

      // 단어 경계(쉼표·줄바꿈·##주석## 경계)는 promptAutocomplete 단일 출처 — PC 편집기와 같은 규칙.
      const getCurWord = () =>
        autocompleteWordAt(
          textareaRef.current.value,
          textareaRef.current.selectionStart,
          appState.fullWordAutoComplete,
        );

      const renderText = () => {
        const text = textareaRef.current.value;
        highlightRef.current.innerHTML =
          highlight(text, getCurWord(), true) + '<span></span><br>';
      };

      const pushHistory = () => {
        const text = textareaRef.current.value;
        const start = textareaRef.current.selectionStart;
        const end = textareaRef.current.selectionEnd;
        if (history.length > MAX_HISTORY_SIZE) {
          history.shift();
        }
        history.push({ text, cursorPos: [start, end], copmositionBuffer: [] });
        redo.clear();
      };

      // 칩 조작(가중치·주석)의 텍스트 치환 결과를 적용 — 값·커서 → onUpdated → 하이라이트 → 히스토리.
      const applyCaretEdit = (adjusted: PromptWeightAdjustment | undefined) => {
        if (!adjusted) return;
        textareaRef.current.value = adjusted.text;
        textareaRef.current.selectionStart = adjusted.selectionStart;
        textareaRef.current.selectionEnd = adjusted.selectionEnd;
        onUpdated(adjusted.text);
        renderText();
        pushHistory();
      };

      const adjustWeight = (delta: number) => {
        applyCaretEdit(
          adjustPromptWeightAtSelection(
            textareaRef.current.value,
            textareaRef.current.selectionStart,
            textareaRef.current.selectionEnd,
            delta,
          ),
        );
      };

      const toggleComment = () => {
        applyCaretEdit(
          togglePromptCommentAtSelection(
            textareaRef.current.value,
            textareaRef.current.selectionStart,
            textareaRef.current.selectionEnd,
          ),
        );
      };

      const doUndo = () => {
        if (history.length > 1) {
          const prev = history.pop()!;
          redo.push(prev);
          const entry = history.peekBack()!;
          textareaRef.current.value = entry.text;
          onUpdated(entry.text);
          if (!isMobile) {
            textareaRef.current.selectionStart = entry.cursorPos[0];
            textareaRef.current.selectionEnd = entry.cursorPos[1];
          }
          const text = textareaRef.current.value;
          highlightRef.current.innerHTML =
            highlight(text, getCurWord(), false) + '<span></span><br>';
        }
      };

      const doRedo = () => {
        if (redo.length > 0) {
          const entry = redo.pop()!;
          history.push(entry);
          textareaRef.current.value = entry.text;
          onUpdated(entry.text);
          textareaRef.current.selectionStart = entry.cursorPos[0];
          textareaRef.current.selectionEnd = entry.cursorPos[1];
          renderText();
        }
      };

      // 「이 칸에서 찾기」 손잡이(2026-11-22, 키보드 위 칩의 찾기 모드). 바꾸기 순서는 applyCaretEdit 와 같다
      // (값·커서 → onUpdated → 색칠 → 히스토리). 색칠은 자동완성을 띄우지 않는 쪽(updateAutoComplete=false)으로,
      // 포커스는 칩의 입력 칸에 그대로 둔다.
      const findTargetRef = useRef<PromptFindTarget | null>(null);
      if (!findTargetRef.current) {
        findTargetRef.current = {
          getText: () => textareaRef.current?.value ?? '',
          getSelection: () => {
            const ta = textareaRef.current;
            if (!ta) return [0, 0];
            return [ta.selectionStart ?? 0, ta.selectionEnd ?? 0];
          },
          isReadOnly: () => !!disabledRef.current,
          applyFindEdit: (compute) => {
            const ta = textareaRef.current;
            if (!ta || disabledRef.current) return null;
            const result = compute(ta.value);
            if (!result || result.text === ta.value) return null;
            ta.value = result.text;
            ta.selectionStart = result.caret[0];
            ta.selectionEnd = result.caret[1];
            onUpdated(result.text);
            highlightRef.current.innerHTML =
              highlight(result.text, '', false) + '<span></span><br>';
            pushHistory();
            return result.text;
          },
          getHighlightRoot: () => highlightRef.current,
          getScrollContainer: () => scrollRef.current,
          focusAt: (start, end) => {
            const ta = textareaRef.current;
            if (!ta) return;
            ta.focus();
            try {
              ta.setSelectionRange(start, end);
            } catch {}
          },
        };
      }

      useEffect(() => {
        if (!textareaRef.current || !highlightRef.current) return;
        const handleInput = () => {
          const text = textareaRef.current.value;
          renderText();
          pushHistory();
          onUpdated(text);
        };

        textareaRef.current.addEventListener('input', handleInput);
        textareaRef.current.addEventListener('focus', onFocus);
        textareaRef.current.addEventListener('blur', onBlur);
        // 키보드 위 가중치 칩(MobileKeyboardChip)이 편집기 트리 밖에서 조절할 수 있게 포커스 동안 핸들을 등록한다.
        const focusHandle: FocusedPromptEditor = {
          element: textareaRef.current,
          adjustWeight,
          getCaretWeight: () =>
            getPromptWeightAtSelection(
              textareaRef.current.value,
              textareaRef.current.selectionStart ?? 0,
            ),
          toggleComment,
          isCaretInComment: () =>
            !!getPromptCommentAtSelection(
              textareaRef.current.value,
              textareaRef.current.selectionStart ?? 0,
            ),
          find: findTargetRef.current!,
          leave: () => leaveRef.current?.(),
        };
        const registerFocus = () => setFocusedPromptEditor(focusHandle);
        const unregisterFocus = () => clearFocusedPromptEditor(focusHandle);
        textareaRef.current.addEventListener('focus', registerFocus);
        textareaRef.current.addEventListener('blur', unregisterFocus);
        if (document.activeElement === textareaRef.current) registerFocus();

        // 초기 렌더링 (자동완성 트리거 없이 하이라이트만)
        {
          const text = textareaRef.current.value;
          highlightRef.current.innerHTML =
            highlight(text, getCurWord(), false) + '<span></span><br>';
          pushHistory();
          onUpdated(text);
        }

        const handleWindowMouseDown = (e: any) => {
          closeAutoComplete();
        };
        window.addEventListener('mousedown', handleWindowMouseDown);
        return () => {
          window.removeEventListener('mousedown', handleWindowMouseDown);
          // 언마운트 — 칩이 찾기 모드로 붙잡고 있어도 내리고 알린다(칩이 찾기 모드를 닫는다).
          // 언마운트 때는 ref 가 먼저 비워지므로 아래 조기 반환보다 앞에서 부른다.
          disposeFocusedPromptEditor(focusHandle);
          if (!textareaRef.current) return;
          textareaRef.current.removeEventListener('input', handleInput);
          textareaRef.current.removeEventListener('focus', onFocus);
          textareaRef.current.removeEventListener('blur', onBlur);
          textareaRef.current.removeEventListener('focus', registerFocus);
          textareaRef.current.removeEventListener('blur', unregisterFocus);
        };
      }, []);

      useImperativeHandle(ref, () => ({
        onCloseAutoComplete: () => {
          isAutoComplete.current = false;
        },
        onOpenAutoComplete: () => {
          isAutoComplete.current = true;
        },
        setCurWord: (word: string) => {
          // 기본 모드는 커서 왼쪽만, 전체 단어 모드는 커서 오른쪽도 포함해 교체. `##` 두 글자 사이면 아무것도 하지 않음.
          const replaced = replaceAutocompleteWordAt(
            textareaRef.current.value,
            textareaRef.current.selectionStart,
            word,
            appState.fullWordAutoComplete,
          );
          if (!replaced) return;
          const newText = replaced.text;
          textareaRef.current.value = newText;
          onUpdated(newText);
          textareaRef.current.selectionEnd = replaced.caret;
          highlightRef.current.innerHTML =
            highlight(newText, '', false) + '<span></span><br>';
          pushHistory();
        },
        getCaretCoords: async () => {
          const caret = getCaretCoordinates(
            textareaRef.current!,
            textareaRef.current!.selectionEnd,
          );
          const rect = textareaRef.current!.getBoundingClientRect();
          return [caret.left + rect.left, caret.top + rect.top];
        },
        getCaretSegment: () => {
          const ta = textareaRef.current;
          if (!ta) return '';
          return promptSegmentAt(ta.value, ta.selectionStart ?? 0);
        },
        adjustWeight: (delta: number) => {
          adjustWeight(delta);
        },
        undo() {
          doUndo();
        },
        getFindTarget: () => findTargetRef.current!,
      }));

      useEffect(() => {
        if (!textareaRef.current || !highlightRef.current) return;
        // 바깥에서 바뀐 값(작가 접두 일괄 변경·찾기 및 변환 등)을 textarea 에 반영한다(2026-09-25 결함 수정).
        // 예전에는 하이라이트만 다시 그려 화면의 글자가 프리셋과 어긋났다. 사용자 입력은 값이 같아 건너뛴다.
        if (typeof value === 'string' && textareaRef.current.value !== value) {
          textareaRef.current.value = value;
        }
        const text = textareaRef.current.value;
        highlightRef.current.innerHTML =
          highlight(text, getCurWord(), false) + '<span></span><br>';
        pushHistory();
      }, [value]);

      return (
        <div ref={scrollRef} className="w-full h-full overflow-auto">
          <div ref={containerRef} className="native-text-area-container" style={{ marginRight: 'var(--prompt-tools-width, 0px)' }}>
            <div
              ref={highlightRef}
              className="native-text-area-highlight select-none"
            ></div>
            <textarea
              ref={textareaRef}
              className="native-text-area-input native-text-area-highlight"
              defaultValue={value}
              disabled={disabled}
              onWheel={(e: any) => {
                if (!e.ctrlKey || e.deltaY === 0) return;
                e.preventDefault();
                closeAutoComplete();
                adjustWeight(e.deltaY < 0 ? 0.05 : -0.05);
              }}
              onKeyDown={(e: any) => {
                // 외장 키보드 Ctrl+3 주석 토글(2026-11-22) — 고른 범위 그대로. 키보드 위 # 칩(toggleComment)은 종전 인자 그대로.
                if (isPromptCommentToggleKey(e)) {
                  e.preventDefault();
                  e.stopPropagation();
                  closeAutoComplete();
                  applyCaretEdit(
                    togglePromptCommentAtSelection(
                      textareaRef.current.value,
                      textareaRef.current.selectionStart,
                      textareaRef.current.selectionEnd,
                      { useSelectedText: true },
                    ),
                  );
                  return;
                }
                if (
                  e.ctrlKey &&
                  (e.key === 'ArrowUp' || e.key === 'ArrowDown')
                ) {
                  e.preventDefault();
                  closeAutoComplete();
                  adjustWeight(e.key === 'ArrowUp' ? 0.05 : -0.05);
                } else if (e.key === 'ArrowUp') {
                  if (isAutoComplete.current) {
                    e.preventDefault();
                  }
                  onUpArrow();
                } else if (e.key === 'ArrowDown') {
                  if (isAutoComplete.current) {
                    e.preventDefault();
                  }
                  onDownArrow();
                } else if (e.key === 'Enter') {
                  if (isAutoComplete.current) e.preventDefault();
                  onEnter();
                } else if (e.key === 'Escape') {
                  if (isAutoComplete.current) {
                    e.preventDefault();
                    e.stopPropagation();
                  }
                  onEsc();
                } else if (
                  (e.key === 'z' || e.key === 'Z') &&
                  (e.metaKey || e.ctrlKey)
                ) {
                  e.preventDefault();
                  if (e.shiftKey) doRedo();
                  else doUndo();
                } else if (e.key === 'y' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  doRedo();
                }
              }}
            ></textarea>
          </div>
        </div>
      );
    },
  ),
);

// 커서 구획의 작가 판별용 태그 DB 조회(앱 수명 동안 캐시).
// 접두 없는 작가 = 작가 라이브러리 이름 또는 태그 DB 작가(artistTags.makeArtistLookup, 2026-10-05 라이브러리 대조 추가).
const caretArtistLookup = makeArtistLookup(
  (w) => backend.lookupTag(w),
  (n) => !!artistLibraryService.findArtistByName(n),
);

/**
 * 편집기 부속 버튼(작가 라이브러리 열기)을 편집기 바깥 라벨 줄에 두기 위한 슬롯(2026-09-26 사용자 요청).
 * 라벨 줄(PreSetEdtior EditorField)이 공급자를 두면 편집기는 버튼을 그 줄 오른쪽 끝으로 보내고 안에는 그리지 않는다
 * (우상단 안쪽 버튼이 첫 줄 프롬프트를 가리던 문제). 공급자가 없는 호출부(캐릭터·퀵 수정·조각 등)는 안쪽 우상단 폴백.
 */
export const PromptAccessorySlotContext = createContext<
  ((node: React.ReactNode) => void) | null
>(null);

/**
 * PC 아이콘 띠([크게 편집][돋보기][작가])를 칸 밖 자리에 그리기 위한 자리(2026-12-12 사용자 결정 — 조합 셀).
 * 좁은 칸에서는 오른쪽 글자 금지 띠가 폭을 많이 차지하므로, 공급자가 자리(요소)를 주면 아이콘을 그 자리에 가로로 그리고
 * 칸 안의 띠는 비우지 않는다. 「크게 편집」 창이 열린 동안과 모바일은 종전 그대로 칸 안. 공급자가 없으면 종전 그대로.
 */
export const PromptIconHostContext = createContext<HTMLElement | null>(null);

const PromptEditTextArea = observer(
  ({
    value,
    onChange,
    disabled,
    whiteBg,
    delegate,
    lineHighlight,
    innerRef,
    className: extraClassName,
  }: PromptEditTextAreaProps) => {
    const { curSession } = appState;
    const editorRef = useRef<EditTextAreaRef | null>(null);
    // 가중치 숫자 태그 공백 보정(N1) 편집 확정 확인 — 칸에 들어올 때의 텍스트와 지금 텍스트(편집기 입력·외부 값).
    const textRef = useRef(value);
    const focusTextRef = useRef<string | null>(null);
    const onChangeRef = useLatest(onChange);
    const disabledRef = useLatest(disabled);
    useEffect(() => {
      textRef.current = value;
    }, [value]);
    const historyRef = useRef<Denque<HistoryEntry>>(new Denque<HistoryEntry>());
    const redoRef = useRef<Denque<HistoryEntry>>(new Denque<HistoryEntry>());
    const [tags, setTags] = useState<any[]>([]);
    const [selectedTag, setSelectedTag] = useState<number>(0);
    const [curWord, setCurWord] = useState<string>('');
    const [clientX, setClientX] = useState(0);
    const [clientY, setClientY] = useState(0);
    const tagsRef = useLatest(tags);
    const [id, setId] = useState(0);
    const cntRef = useRef(0);
    const selectedTagRef = useLatest(selectedTag);
    const curWordRef = useLatest(curWord);
    const [fullScreen, setFullScreen] = useState(false);
    const accessorySlot = useContext(PromptAccessorySlotContext);
    // 아이콘을 칸 밖 자리에 그리는가(PC·자리 있음·크게 편집 창이 아닐 때)
    const iconHost = useContext(PromptIconHostContext);
    const iconHosted = !isMobile && !!iconHost && !fullScreen;
    // 모바일 「탭=확장 창」(클래식 동작). 자체 집중 모드가 있는 곳(V2 시트·PromptFocusShell·씬 편집 창)은 false 로 감싼다.
    const autoExpand = useContext(PromptAutoExpandContext);
    // 커서가 놓인 구획이 작가 태그면 그 이름(접두 제거). 「작가 라이브러리」 버튼이 라벨 줄 슬롯(있으면) 또는 편집기 오른쪽 위에 뜬다(2026-09-26).
    // 접두가 있으면 즉시, 없으면 태그 DB 조회(캐시). 입력·클릭·키·selectionchange 뒤 150ms 디바운스.
    const [caretArtist, setCaretArtist] = useState<string | null>(null);
    const rootRef = useRef<HTMLDivElement | null>(null);
    // 낮은 칸은 가로 배치한다. 실제 버튼 수와 폭을 재서 AI·작가 버튼이 바뀌어도 본문을 가리지 않는다.
    const iconBoxRef = useRef<HTMLDivElement | null>(null);
    const [iconStack, setIconStack] = useState(true);
    useLayoutEffect(() => {
      const root = rootRef.current;
      const box = iconBoxRef.current;
      if (!root || !box || iconHosted) return undefined;
      const measure = () => {
        // 항상 세로 배치의 본문 폭으로 판정한다. 가로 여백으로 늘어난 줄 수를
        // 다시 판정에 쓰면 자동 높이 칸에서 두 배치가 서로를 계속 호출한다.
        root.style.removeProperty('--prompt-tools-width');
        if (!isMobile) {
          const expand = box.querySelector<HTMLElement>('[data-prompt-expand-toggle]');
          setIconStack(fitsPromptIconStack(
            root.clientHeight,
            expand?.offsetHeight ?? 0,
            box.querySelectorAll('button').length,
          ));
        }
        if ((isMobile || !iconStack) && box.querySelector('[data-prompt-delegate]')) {
          root.style.setProperty('--prompt-tools-width', (box.offsetWidth + 4) + 'px');
        }
      };
      measure();
      if (typeof ResizeObserver === 'undefined') return undefined;
      const ro = new ResizeObserver(measure);
      ro.observe(root);
      ro.observe(box);
      return () => {
        ro.disconnect();
        root.style.removeProperty('--prompt-tools-width');
      };
    }, [fullScreen, iconHosted, iconStack]);
    // 칸 밖 자리에서는 항상 가로
    const iconColumn = iconHosted ? false : iconStack;
    const caretTimer = useRef<number | null>(null);
    const caretSeq = useRef(0);
    const refreshCaretArtist = () => {
      if (caretTimer.current) window.clearTimeout(caretTimer.current);
      caretTimer.current = window.setTimeout(async () => {
        caretTimer.current = null;
        const seq = (caretSeq.current += 1);
        const seg = editorRef.current?.getCaretSegment?.() ?? '';
        // 구획 → 핵심 이름(가중치·괄호·공백·접두 제거)은 artistTags 단일 출처.
        const cand = artistNameOfSegment(seg);
        let name: string | null = null;
        if (cand && (cand.prefixed || (await caretArtistLookup(cand.name)))) name = cand.name;
        if (seq === caretSeq.current) setCaretArtist(name);
      }, 150);
    };
    useEffect(() => {
      const onSel = () => {
        const root = rootRef.current;
        if (root && document.activeElement && root.contains(document.activeElement)) refreshCaretArtist();
      };
      document.addEventListener('selectionchange', onSel);
      return () => {
        document.removeEventListener('selectionchange', onSel);
        if (caretTimer.current) window.clearTimeout(caretTimer.current);
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    // 모바일 확장 창이 열려 있는 동안 Android 뒤로 가기는 이 창만 닫는다(포커스도 해제). 키보드가 떠 있으면 첫
    // 뒤로 가기는 시스템이 키보드를 내리는 데 쓰고, 그다음 뒤로 가기가 여기로 온다 — 예전에는 그 뒤로 가기가
    // 바깥(하단 시트 등)을 통째로 닫아 버렸다(2026-09-22 실기기 5차).
    const closeFullScreenRef = useRef<() => void>(() => {});
    useEffect(() => {
      if (!isMobile || !fullScreen) return undefined;
      const handle = backStackService.push(() => closeFullScreenRef.current());
      return () => handle.remove();
    }, [fullScreen]);
    const EditTextAreaImpl = isMobile
      ? NativeEditTextArea
      : EmulatedEditTextArea;

    const closeAutoComplete = () => {
      setTags([]);
      setSelectedTag(0);
      editorRef.current!.onCloseAutoComplete();
      setId((id) => id + 1);
    };

    // 「이 칸에서 찾기·바꾸기」(2026-11-22) — PC 는 아이콘 줄 돋보기 + 칸 밖에 뜨는 검색 줄(PromptFindBar),
    // 모바일은 키보드 위 칩(MobileKeyboardChip)의 찾기 모드. 키보드 단축키는 만들지 않는다(사용자 결정).
    // 닫힘: ✕·돋보기 다시 누름·검색 줄 입력 칸 Esc(닫기 관문 맨 위 층) = 편집기로 포커스 복귀,
    // 검색 줄과 이 칸 밖 pointerdown·포커스 이동 = 포커스는 건드리지 않음. 한 번에 한 칸만(다른 칸 돋보기 = 밖 누름).
    const [findOpen, setFindOpen] = useState(false);
    const findOpenRef = useRef(false);
    const findBarRef = useRef<HTMLDivElement | null>(null);
    const findTarget =
      !isMobile && findOpen ? editorRef.current?.getFindTarget() ?? null : null;
    const finder = usePromptFind(findTarget, findOpen && !isMobile);
    const finderRef = useRef(finder);
    finderRef.current = finder;
    const closeFind = (focusEditor: boolean) => {
      if (!findOpenRef.current) return;
      findOpenRef.current = false;
      setFindOpen(false);
      if (focusEditor) finderRef.current.focusBack();
    };
    const openFind = () => {
      closeAutoComplete();
      findOpenRef.current = true;
      setFindOpen(true);
    };
    useBackLayer(findOpen, () => closeFind(true));
    useEffect(() => {
      if (!findOpen) return undefined;
      const inside = (t: EventTarget | null) => {
        const n = t as Node | null;
        if (!n) return false;
        return !!(
          rootRef.current?.contains(n) || findBarRef.current?.contains(n)
        );
      };
      const onDown = (e: Event) => {
        if (!inside(e.target)) closeFind(false);
      };
      const onFocusIn = (e: Event) => {
        if (!inside(e.target)) closeFind(false);
      };
      window.addEventListener('pointerdown', onDown, true);
      window.addEventListener('mousedown', onDown, true);
      document.addEventListener('focusin', onFocusIn);
      return () => {
        window.removeEventListener('pointerdown', onDown, true);
        window.removeEventListener('mousedown', onDown, true);
        document.removeEventListener('focusin', onFocusIn);
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [findOpen]);

    const onUpArrow = () => {
      if (tagsRef.current.length === 0) return;
      setSelectedTag(
        (selectedTagRef.current - 1 + tagsRef.current.length) %
          tagsRef.current.length,
      );
    };
    const onDownArrow = () => {
      if (tagsRef.current.length === 0) return;
      setSelectedTag((selectedTagRef.current + 1) % tagsRef.current.length);
    };
    const onEsc = () => {
      closeAutoComplete();
    };
    const onUpdated = (text: string) => {
      textRef.current = text;
      onChange(text);
    };
    const highlight = (
      text: string,
      word: string,
      updateAutoComplete: boolean,
    ) => {
      if (updateAutoComplete) {
        if (word === '') {
          closeAutoComplete();
        } else {
          cntRef.current++;
          const myId = cntRef.current;
          const query = trimAutocompleteWord(word);
          const searchPromise = word.startsWith('<')
            ? backend.searchPieces(query)
            : backend.searchTags(query, autocompleteTagCategory(word));
          searchPromise.then(async (tags: any[]) => {
            if (myId !== cntRef.current) return;
            if (tags.length > 0) {
              const [x, y] = await editorRef.current!.getCaretCoords();
              setClientX(x);
              setClientY(y);
              setSelectedTag(0);
              setCurWord(word);
              setTags(tags);
              editorRef.current!.onOpenAutoComplete();
            } else {
              closeAutoComplete();
            }
          });
        }
      }
      return highlightPrompt(curSession!, text, lineHighlight ?? false);
    };
    const onEnter = () => {
      if (tagsRef.current.length === 0) return;
      const tag = tagsRef.current[selectedTagRef.current];
      const tagWord =
        tag.redirect.trim() !== 'null' ? tag.redirect.trim() : tag.word;
      const newWord = replaceMiddleWord(curWordRef.current, tagWord);
      editorRef.current!.setCurWord(newWord);
      closeAutoComplete();
    };

    const onSelectTag = (idx: number) => {
      if (tagsRef.current.length === 0) return;
      const tag = tagsRef.current[idx];
      const tagWord =
        tag.redirect.trim() !== 'null' ? tag.redirect.trim() : tag.word;
      const newWord = replaceMiddleWord(curWordRef.current, tagWord);
      editorRef.current!.setCurWord(newWord);
      closeAutoComplete();
    };

    // 모바일 포커스 확대(2026-09-27 클래식 복원, PromptAutoExpandContext): 자체 집중 모드가 없는 곳에서는 탭(포커스)만으로
    // 확장 창을 연다 — 축소안(2026-09-22) 이전의 클래식 동작. 창 밖 click 감시는 되살리지 않는다(포커스 순간 요소가 고정
    // 위치로 점프해 click 대상이 바뀌어 열림/닫힘이 탭 위치에 따라 갈렸고, 자동완성 항목 탭도 바깥 click 으로 닫히던 원인).
    // 닫기는 X·배경 탭·뒤로 가기. V2 시트·PromptFocusShell·씬 편집 창은 컨텍스트 false 라 인라인 편집(집중 모드)이 기본.
    // PC 는 원래 포커스 확대가 없어 영향 없음.
    const onFoucs = () => {
      if (isMobile && autoExpand && !disabled && !fullScreen) setFullScreen(true);
    };
    const onBlur = () => {};
    // 편집 확정(칸을 떠남) — 가중치 숫자 태그 공백 보정 확인(models/promptWeightSpacingFlow.ts, SPEC §12 N1).
    // blur 순간 동기로 되돌리기 편집 세션 확정을 붙잡고(holdSceneFieldEdit), 다음 틱에 정말 칸을 떠났는지 본 뒤
    // 이 포커스 동안 텍스트가 바뀌었고 보정 후보가 있으면 확인 창. [보정 적용] 의 교체는 같은 편집 세션 안이라
    // 「편집 + 보정」이 되돌리기 1항목. 창이 닫히면(어느 선택이든) 붙잡은 확정을 푼다.
    const onTextBlur = () => {
      const release = holdSceneFieldEdit();
      window.setTimeout(() => {
        const root = rootRef.current;
        const active = document.activeElement;
        // 같은 편집기 안의 다른 입력 요소로 옮겼거나 창 전환(포커스 유지)이면 아직 편집 중.
        if (root && active && root.contains(active) && isTextEntryElement(active)) {
          release();
          return;
        }
        // 이 칸의 「찾기·바꾸기」 검색 줄(PC)·키보드 위 칩 찾기 모드(모바일)로 옮긴 것도 같은 편집기 안(2026-11-22).
        if (
          active &&
          typeof (active as Element).closest === 'function' &&
          (active as Element).closest('[data-prompt-find-bar]')
        ) {
          release();
          return;
        }
        const before = focusTextRef.current;
        focusTextRef.current = null;
        const text = textRef.current;
        if (disabledRef.current || before === null || before === text) {
          release();
          return;
        }
        offerWeightSpacing(
          text,
          (padded) => {
            // 창이 떠 있는 동안 다른 경로로 값이 바뀌었으면 덮어쓰지 않는다.
            if (textRef.current !== text) return;
            textRef.current = padded;
            onChangeRef.current(padded);
          },
          { appState, backend, onConfigChanged: () => sessionService.configChanged() },
        )
          .catch(() => {})
          .finally(release);
      }, 0);
    };
    const closeFullScreen = () => {
      setFullScreen(false);
      // 배경 탭·뒤로 가기 = 편집 끝. 포커스도 풀어 키보드를 내린다(X 버튼은 인라인 편집을 이어갈 수 있게 포커스 유지).
      const active = document.activeElement as HTMLElement | null;
      if (active && typeof active.blur === 'function') active.blur();
    };
    closeFullScreenRef.current = closeFullScreen;

    // 작가 라이브러리 버튼. 슬롯이 있으면 라벨 줄로(editor 밖), 없으면 편집기 안 우상단.
    const artistButton = (name: string, extra: string) => (
      <button
        type="button"
        data-caret-artist-btn
        title={`작가 라이브러리에서 「${name}」 열기`}
        aria-label={`작가 라이브러리에서 ${name} 열기`}
        className={
          'flex items-center gap-1 px-1.5 h-5 rounded-md text-[11px] leading-none bg-[var(--c-zone)] border line-color text-link opacity-90 hover:opacity-100 max-w-[10rem] ' +
          extra
        }
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          appState.openArtistInLibrary(name);
        }}
      >
        <ActionIcon id="artist" size={10} className="flex-none" />
        <span className="truncate">{name}</span>
      </button>
    );
    // PC 세로 쌓기 때의 작가 버튼 — 이름 알약 대신 아이콘 하나(오른쪽 띠 폭 안에 들어가게). 이름은 title·aria-label 로.
    const artistStackButton = (name: string, cls = 'mr-1') => (
      <button
        type="button"
        data-caret-artist-btn
        title={`작가 라이브러리에서 「${name}」 열기`}
        aria-label={`작가 라이브러리에서 ${name} 열기`}
        className={'text-link opacity-90 hover:opacity-100 ' + cls}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          appState.openArtistInLibrary(name);
        }}
      >
        <ActionIcon id="artist" />
      </button>
    );
    useEffect(() => {
      if (!accessorySlot) return undefined;
      accessorySlot(caretArtist ? artistButton(caretArtist, '') : null);
      return () => accessorySlot(null);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [caretArtist, accessorySlot]);

    // 입력창 배경 토큰(--c-input-bg)을 따라 커스터마이징 반영. 기본값은 기존 외형과
    // 동일(다크=slate-700, 라이트=gray-200). 전체화면(확장 창)도 동일 토큰을 써서
    // 테마 커스터마이징이 그대로 반영되도록 한다(그림자만 추가).
    let bgColor = 'bg-[var(--c-input-bg)]';
    if (fullScreen) bgColor = 'bg-[var(--c-input-bg)] shadow-lg';

    // 「크게 편집」 버튼 — PC·모바일 아이콘 줄 공용(PC 세로 쌓기에서는 맨 위).
    const expandButton = (
      <Tooltip content={!fullScreen ? '크게 편집' : '크게 편집 닫기'}>
        <button
          data-prompt-expand-toggle
          aria-label={!fullScreen ? '크게 편집' : '크게 편집 닫기'}
          onClick={() => {
            if (!disabled) setFullScreen(!fullScreen);
          }}
          // 색 = --c-icon-text, 평소 0.85·hover 1(UI 정돈 그룹 1 — 종전 gray-500/slate-400 에 opacity-50 이라 잘 안 보였다)
          className={'text-[var(--c-icon-text)] opacity-[0.85] hover:opacity-100' + (iconHosted ? '' : ' mr-1 mt-1')}
        >
          {!fullScreen ? <FaExpand></FaExpand> : <FaTimes></FaTimes>}
        </button>
      </Tooltip>
    );

    return (
      <>
        <div
          ref={(el: HTMLDivElement | null) => {
            rootRef.current = el;
            if (typeof innerRef === 'function') innerRef(el);
            else if (innerRef) innerRef.current = el;
          }}
          onKeyUp={refreshCaretArtist}
          onClick={refreshCaretArtist}
          onFocusCapture={(e) => {
            refreshCaretArtist();
            // 바깥에서 이 칸으로 들어온 순간의 텍스트 — 편집 확정 때 「바뀌었는가」 판정(가중치 공백 확인).
            if (focusTextRef.current === null && isTextEntryElement(e.target as Element)) {
              focusTextRef.current = textRef.current;
            }
          }}
          onBlurCapture={(e) => {
            // 편집기 밖으로 나가면 버튼을 거둔다(버튼 자체로 가는 포커스는 유지)
            window.setTimeout(() => {
              const root = rootRef.current;
              if (root && !(document.activeElement && root.contains(document.activeElement))) setCaretArtist(null);
            }, 0);
            if (isTextEntryElement(e.target as Element)) onTextBlur();
          }}
          spellCheck={false}
          draggable={true}
          onDragStart={(event) => event.preventDefault()}
          className={
            bgColor +
            (!fullScreen
              ? // input-ring: 인라인 입력 창 윤곽(B1). 전체화면은 shadow-lg 와 box-shadow 가
                // 겹치므로 제외(그림자가 경계 역할). prompt-edit-ring: 입력 중(:focus-within)이면 같은 1px 링이
                // --c-focus-ring 색으로 바뀐다(UI 정돈 그룹 2-a, App.css — 굵기·레이아웃 불변).
                ' input-ring prompt-edit-ring overflow-hidden h-full relative rounded-md'
              : ' left-0 m-4 p-2 overflow-hidden fixed z-[var(--z-prompt-popup)] h-96 prompt-full rounded-lg') +
            (extraClassName ? ' ' + extraClassName : '')
          }
        >
          {isMobile ? (
            // 모바일의 돋보기는 키보드 위 칩에 있다.
            <div ref={iconBoxRef} data-prompt-icon-column="row" className="absolute right-0 top-0 z-10 flex items-center gap-1">
              {!disabled && delegate}
              {caretArtist && !accessorySlot && (delegate ? artistStackButton(caretArtist, 'mt-1') : artistButton(caretArtist, 'mt-1'))}
              {expandButton}
            </div>
          ) : (
            // PC: 오른쪽 띠에 세로로 [크게 편집][돋보기][작가](DOM 순서도 이 순서). 칸이 낮으면 이 칸만
            // flex-row-reverse 로 종전 가로 모습 [작가][돋보기][크게 편집]. leading-none = 아이콘 높이를 1em 으로 줄여 낮은 칸에서도 쌓이게.
            // 칸 밖 자리(PromptIconHostContext)가 있으면 같은 아이콘을 그 자리에 가로로 그린다("host" — 여백 클래스 없음).
            (() => {
              const column = (
                <div
                  ref={iconBoxRef}
                  data-prompt-icon-column={iconHosted ? 'host' : iconColumn ? 'stack' : 'row'}
                  className={
                    (iconHosted ? 'flex leading-none ' : 'absolute right-0 top-0 z-10 flex leading-none ') +
                    (iconColumn
                      ? 'flex-col items-center gap-0.5'
                      : 'flex-row-reverse items-center gap-1')
                  }
                >
                  {expandButton}
                  <Tooltip content="이 칸에서 찾기">
                    <button
                      type="button"
                      data-prompt-find-toggle
                      aria-label="이 칸에서 찾기"
                      aria-pressed={findOpen}
                      // 편집기의 선택·포커스를 지킨다(고른 글자를 찾는 말로 넣기 위해). 비활성 칸에서도 열린다(찾기만).
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (findOpenRef.current) closeFind(true);
                        else openFind();
                      }}
                      // 크게 편집 버튼과 같은 색 규칙, 열려 있는 동안은 켜짐 색(--c-focus-ring)
                      className={
                        (findOpen
                          ? 'text-[color:var(--c-focus-ring)] opacity-100'
                          : 'text-[var(--c-icon-text)] opacity-[0.85] hover:opacity-100') +
                        // 세로 = 크게 편집과 같은 띠(mr-1), 가로 = 종전(mt-1), 칸 밖 자리 = 여백 없음
                        (iconHosted ? '' : iconColumn ? ' mr-1' : ' mt-1')
                      }
                    >
                      <FaSearch></FaSearch>
                    </button>
                  </Tooltip>
                  {!disabled && delegate}
                  {caretArtist &&
                    !accessorySlot &&
                    (iconHosted
                      ? artistStackButton(caretArtist, '')
                      : iconColumn
                        ? artistStackButton(caretArtist)
                        : delegate ? artistStackButton(caretArtist, 'mt-1') : artistButton(caretArtist, 'mt-1'))}
                </div>
              );
              return iconHosted && iconHost ? createPortal(column, iconHost) : column;
            })()
          )}
          <EditTextAreaImpl
            ref={editorRef}
            value={value}
            disabled={disabled}
            noIconBand={iconHosted}
            highlight={highlight}
            onUpdated={onUpdated}
            history={historyRef.current}
            redo={redoRef.current}
            onUpArrow={onUpArrow}
            onDownArrow={onDownArrow}
            onEnter={onEnter}
            onEsc={onEsc}
            closeAutoComplete={closeAutoComplete}
            onFocus={onFoucs}
            onBlur={onBlur}
            onExternalLeave={onTextBlur}
          />
          {isMobile && fullScreen && (
            <div className="absolute right-0 bottom-0 z-10 p-1 active:brightness-90">
              <FaUndo
                size={20}
                role="button"
                aria-label="실행 취소"
                className="opacity-50 mr-1 mb-1"
                onClick={() => {
                  editorRef.current!.undo();
                }}
              />
            </div>
          )}
        </div>
        <PromptAutoComplete
          key={id}
          curWord={curWord}
          tags={tags}
          clientX={clientX}
          clientY={clientY}
          selectedTag={selectedTag}
          onSelectTag={onSelectTag}
        />
        {findOpen && !isMobile && (
          <PromptFindBar
            ref={findBarRef}
            finder={finder}
            anchor={rootRef.current}
            layoutKey={fullScreen}
            onClose={() => closeFind(true)}
            onLeave={(e) => {
              if (isTextEntryElement(e.target as Element)) onTextBlur();
            }}
          />
        )}
        {fullScreen && (
          <div
            className="fixed bg-black opacity-15 w-screen h-screen top-0 left-0 z-[var(--z-prompt-back)]"
            onClick={closeFullScreen}
          ></div>
        )}
      </>
    );
  },
);

export default PromptEditTextArea;
