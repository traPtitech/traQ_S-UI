<template>
  <div role="status">
    <Transition
      :enter-from-class="$style.hidden"
      :leave-to-class="$style.hidden"
    >
      <div v-if="status" :class="$style.banner" :data-status="status">
        <div
          v-for="(message, key) in messages"
          :key="key"
          :class="$style.message"
          :aria-hidden="status !== key"
        >
          <AIcon :name="message.icon" mdi :size="16" aria-hidden="true" />
          <span>{{ message.text }}</span>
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
    text: 'インターネットに接続されていません'
  },
  restarting: {
    icon: 'refresh',
    text: 'サーバーを再起動しています'
  },
  reconnecting: { icon: 'refresh', text: '再接続しています…' },
  unavailable: {
    icon: 'alert',
    text: 'サーバーに接続できません'
  },
  recovered: { icon: 'check', text: '再接続しました' }
} satisfies Record<ConnectionStatus, { icon: string; text: string }>
</script>

<style lang="scss" module>
.hidden {
  opacity: 0;
}

.banner {
  @include size-caption;
  @include background-accent-primary;
  @include color-common-text-white-primary;
  display: grid;
  height: 100%;

  &[data-status='offline'],
  &[data-status='reconnecting'],
  &[data-status='recovered'] {
    @include background-tertiary;
    @include color-text-primary;
  }

  &[data-status='unavailable'] {
    @include background-accent-error;
  }

  &[data-status='recovered'] svg {
    color: $theme-accent-online-default;
  }
}

.message {
  grid-area: 1 / 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 4px 12px;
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
    .banner {
      transition:
        opacity 250ms ease,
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
