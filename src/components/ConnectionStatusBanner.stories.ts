import type { Meta, StoryObj } from '@storybook/vue3-vite'

import { connectionStatuses } from '/@/types/connection'

import ConnectionStatusBanner from './ConnectionStatusBanner.vue'

const meta = {
  title: 'ConnectionStatusBanner',
  component: ConnectionStatusBanner,
  argTypes: {
    status: {
      control: 'select',
      options: connectionStatuses
    }
  }
} satisfies Meta<typeof ConnectionStatusBanner>

export default meta
type Story = StoryObj<typeof meta>

export const Restarting: Story = { args: { status: 'restarting' } }
export const Reconnecting: Story = { args: { status: 'reconnecting' } }
export const Unavailable: Story = { args: { status: 'unavailable' } }
export const Offline: Story = { args: { status: 'offline' } }
export const Recovered: Story = { args: { status: 'recovered' } }
