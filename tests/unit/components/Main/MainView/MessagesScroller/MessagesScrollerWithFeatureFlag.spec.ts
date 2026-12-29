import { computed, h, nextTick, ref, shallowRef } from 'vue'

import { enableAutoUnmount, mount } from '@vue/test-utils'

import ClipElement from '/@/components/Main/MainView/MessageElement/ClipElement.vue'
import Scroller from '/@/components/Main/MainView/MessagesScroller/MessagesScrollerWithFeatureFlag.vue'
import { unrefElement } from '/@/lib/dom/unrefElement'

const featureFlags = ref({ message_scroll_anchor: { enabled: false } })

vi.mock('/@/store/app/featureFlagSettings', () => ({
  useFeatureFlagSettings: () => ({ featureFlags })
}))
vi.mock('vue-router', () => ({ useRoute: () => ({}) }))
vi.mock('/@/router', () => ({ isMessageScrollerRoute: () => false }))
vi.mock('/@/store/entities/stamps', () => ({
  useStampsStore: () => ({ stampsMapFetched: ref(true) })
}))
vi.mock('/@/store/ui/mainView', () => ({
  useMainViewStore: () => ({ lastScrollPosition: ref(0) })
}))
vi.mock('/@/store/entities/messages', () => ({
  useMessagesStore: () => ({ messagesMap: ref(new Map([['a', {}]])) })
}))
vi.mock('/@/store/ui/messageEditingStateStore', () => ({
  useMessageEditingStateStore: () => ({ editingMessageId: ref() })
}))
vi.mock('/@/composables/useResponsive', () => ({
  default: () => ({ isMobile: ref(false) })
}))
vi.mock('/@/composables/message/useEmbeddings', () => ({
  default: () => ({ embeddingsState: { quoteMessageIds: ['b'] } })
}))
vi.mock('/@/store/ui/modal', () => ({
  useModalStore: () => ({ shouldShowModal: ref(false) })
}))
vi.mock('/@/components/Main/MainView/MessageElement/MessageTools.vue', () => ({
  default: {},
  useMessageToolsHover: () => ({ isHovered: ref(false) })
}))
vi.mock(
  '/@/components/Main/MainView/MessageElement/MessageContents.vue',
  () => ({ default: {} })
)
vi.mock(
  '/@/components/Main/MainView/MessageElement/Embeddings/MessageQuoteListItemFooter.vue',
  () => ({ default: {} })
)

enableAutoUnmount(afterEach)
afterEach(() => vi.unstubAllGlobals())

it.each([false, true])(
  'renders the selected scroller and switches at runtime (enabled=%s)',
  async active => {
    featureFlags.value.message_scroll_anchor.enabled = active

    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300)
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(400)
    onTestFinished(() => {
      vi.restoreAllMocks()
    })

    const observe = vi.fn()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = observe
        disconnect = vi.fn()
        unobserve = vi.fn()
      }
    )

    const scroller = shallowRef<InstanceType<typeof Scroller>>()
    const element = computed(() => unrefElement(scroller))
    const onScrollPassive = vi.fn()
    const slot = vi.fn(props => h(ClipElement, props))

    const wrapper = mount(
      {
        render: () =>
          h(
            Scroller,
            {
              ref: scroller,
              messageIds: ['a'],
              isReachedEnd: false,
              isReachedLatest: true,
              lastLoadingDirection: 'latest',
              onScrollPassive
            },
            { default: slot }
          )
      },
      {
        global: {
          mocks: { $boolAttr: Boolean },
          stubs: {
            MessageTools: true,
            MessageContents: true,
            MessageQuoteListItemFooter: true
          }
        }
      }
    )

    const checkScroller = (enabled: boolean) => {
      const root = wrapper.get('[data-testid="channel-viewport"]').element
        .parentElement
      expect(element.value).toBe(root)
      expect(wrapper.find('[data-message-id]').exists()).toBe(enabled)
      expect(slot).toHaveBeenLastCalledWith(
        expect.objectContaining({
          onChangeHeight: enabled ? undefined : expect.any(Function),
          onEntryMessageLoaded: enabled ? undefined : expect.any(Function)
        })
      )

      const clip = wrapper.getComponent(ClipElement).element
      if (enabled) {
        expect(observe).toHaveBeenCalledWith(root, { box: 'content-box' })
        expect(observe).not.toHaveBeenCalledWith(clip, { box: 'border-box' })
      } else {
        expect(observe).toHaveBeenCalledWith(clip, { box: 'border-box' })
      }
    }

    await nextTick()
    checkScroller(active)

    const previous = element.value
    observe.mockClear()
    featureFlags.value.message_scroll_anchor.enabled = !active
    await nextTick()

    expect(element.value).not.toBe(previous)
    checkScroller(!active)

    await wrapper.trigger('scroll')
    expect(onScrollPassive).toHaveBeenCalledOnce()
  }
)
