<template>
  <div
    v-code-blocks="content"
    class="markdown-body"
    :class="$style.content"
    @click="onClick"
    v-html="content"
  />
</template>

<script lang="ts" setup>
import { useCodeBlocks } from '/@/composables/markdown/useCodeBlocks'
import useMarkdownInternalHandler from '/@/composables/markdown/useMarkdownInternalHandler'

const props = defineProps<{
  content: string
  getExpandedCodeBlocks?: () => Set<number> | undefined
}>()

const { vCodeBlocks, handleCodeClick } = useCodeBlocks(props)
const { onClick: handleMarkdownClick } = useMarkdownInternalHandler()

const onClick = (event: MouseEvent) => {
  if (handleCodeClick(event)) {
    event.stopPropagation()
    return
  }

  handleMarkdownClick(event)
}
</script>

<style lang="scss" module>
.content {
  word-break: normal;
  overflow-wrap: break-word; // for Safari
  overflow-wrap: anywhere;
  line-break: loose;
}

.content :global(.code-block) {
  position: relative;

  pre code {
    padding-right: 46px;
  }

  &[data-is-fold] {
    overflow: hidden;
    // markdown-body の直下が末尾でも開閉ボタンの下の余白を保つ。
    margin-bottom: 16px !important;

    pre {
      margin-bottom: 0;
    }
  }

  &[data-is-fold='true'] {
    cursor: pointer;
    background: var(--markdown-code-background);
    border-top-left-radius: 4px;
    border-top-right-radius: 4px;

    pre {
      max-height: calc(6em + 32px);
      mask-image: linear-gradient(black 0% 60%, transparent 100%);
    }
  }

  &[data-is-fold='false'] {
    pre {
      padding-bottom: 16px;
    }

    :global(.code-toggle) svg {
      transform: rotate(180deg);
    }
  }

  button {
    position: absolute;
    display: flex;
    cursor: pointer;

    &:focus-visible {
      outline: 2px solid $theme-accent-primary-default;
      outline-offset: -2px;
    }
  }

  :global(.code-copy) {
    @include color-ui-primary;
    top: 0;
    right: 0;
    padding: 8px 4px 4px 14px;
    background: linear-gradient(
      to right,
      transparent,
      var(--markdown-code-background) 30%
    );
    opacity: 0;
    pointer-events: none;

    &:hover,
    &:focus-visible {
      opacity: 1;
    }
  }

  &:hover :global(.code-copy),
  &:focus-within :global(.code-copy) {
    pointer-events: auto;

    &:not(:hover, :focus-visible) {
      opacity: 0.6;
    }
  }

  :global(.code-toggle) {
    @include color-text-primary;
    @include size-caption;
    bottom: 8px;
    margin: auto;
    left: 0;
    right: 0;
    gap: 4px;
    align-items: center;
    font-weight: bold;
    border-radius: 4px;
    padding: 0 24px 0 12px;
    line-height: 1.5;
    width: fit-content;
    background: $theme-ui-tertiary-default;
    transition:
      opacity 0.15s ease-out,
      transform 0.15s ease-out;
  }

  @media (any-hover: hover) {
    &:not(:hover, :focus-within) :global(.code-toggle) {
      transform: translateY(-8px);
      opacity: 0;
    }
  }
}
</style>
