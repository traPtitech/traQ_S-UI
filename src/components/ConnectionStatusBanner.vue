<template>
  <div role="status">
    <Transition
      :enter-from-class="$style.collapsed"
      :leave-to-class="$style.collapsed"
    >
      <div v-if="status" :class="$style.container">
        <div :class="$style.banner" :data-status="status">
          <div
            v-for="(message, key) in messages"
            :key="key"
            :class="$style.message"
            :aria-hidden="status !== key"
          >
            <AIcon :name="message.icon" mdi :size="18" aria-hidden="true" />
            <span>{{ message.text }}</span>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import AIcon from '/@/components/UI/AIcon.vue'
import type { ConnectionStatus } from '/@/types/connection'

defineProps<{ status: ConnectionStatus | undefined }>()

const messages = {
  offline: {
    icon: 'alert',
    text: 'オフラインです。インターネット接続を確認してください。'
  },
  restarting: {
    icon: 'refresh',
    text: 'サーバーを再起動しています。'
  },
  reconnecting: { icon: 'refresh', text: 'サーバーに再接続しています。' },
  unavailable: {
    icon: 'alert',
    text: 'サーバーに接続できません。再接続を試みています。'
  },
  recovered: { icon: 'check', text: '再接続しました。' }
} satisfies Record<ConnectionStatus, { icon: string; text: string }>
</script>

<style lang="scss" module>
.container {
  display: grid;
  grid-template-rows: 1fr;
}

.collapsed {
  grid-template-rows: 0fr;
  opacity: 0;
  transform: translateY(-6px);
}

.banner {
  @include size-body2;
  @include background-accent-primary;
  @include color-common-text-white-primary;
  display: grid;
  overflow: hidden;

  &[data-status='offline'],
  &[data-status='reconnecting'] {
    @include background-tertiary;
    @include color-text-primary;
  }

  &[data-status='unavailable'] {
    @include background-accent-error;
  }

  &[data-status='recovered'] {
    @include background-primary;
    @include color-text-primary;

    svg {
      color: $theme-accent-online-default;
    }
  }
}

.message {
  // 折り返しの行数が変わっても、接続状態の切り替えで本文を動かさない
  grid-area: 1 / 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 6px 12px;
  text-wrap: pretty;

  svg {
    flex-shrink: 0;
  }

  &[aria-hidden='true'] {
    visibility: hidden;
    opacity: 0;
  }
}

@media (prefers-reduced-motion: no-preference) {
  html[data-eco-mode='false'] {
    .container {
      transition:
        grid-template-rows 250ms ease,
        opacity 250ms ease,
        transform 250ms ease;
    }

    .banner {
      transition:
        background-color 200ms ease,
        color 200ms ease;

      &[data-status='restarting'] [aria-hidden='false'] svg,
      &[data-status='reconnecting'] [aria-hidden='false'] svg {
        animation: spin 1.5s linear infinite;
      }
    }

    .message {
      transition:
        opacity 200ms ease,
        visibility 200ms;
    }
  }
}

@keyframes spin {
  to {
    transform: rotate(1turn);
  }
}
</style>
