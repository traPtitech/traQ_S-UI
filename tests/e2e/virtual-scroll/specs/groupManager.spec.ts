import { groupId } from '../data'
import { expect, test } from '../support'

test('virtualizes all groups and restores the list after editing', async ({
  page
}) => {
  await page.evaluate(() => window.virtualScrollHarness.loadGroups())

  const search = page.getByPlaceholder('グループを検索')
  const list = page.getByRole('region', { name: 'グループ一覧' })
  const firstGroup = list.getByRole('button', { name: 'Group 0000を編集' })
  const lastGroup = list.getByRole('button', { name: 'Group 1199を編集' })
  const closeEditor = page.getByRole('button', { name: 'グループ一覧に戻る' })

  await expect(firstGroup).toBeInViewport()
  await expect(list.getByRole('listitem').first()).toHaveAttribute(
    'aria-setsize',
    '1200'
  )
  await expect.poll(() => list.getByRole('listitem').count()).toBeLessThan(32)

  await list.evaluate(element => {
    element.scrollTop = element.scrollHeight
  })

  await expect(lastGroup).toBeInViewport()
  const scrollOffset = await list.evaluate(element => element.scrollTop)

  await lastGroup.press('Enter')
  const editorHeading = page.getByRole('heading', {
    name: 'ユーザーグループを編集'
  })
  await expect(editorHeading).toBeFocused()
  await expect(page.getByText('Group 1199', { exact: true })).toHaveCount(1)
  await expect(list).toHaveCount(0)

  await closeEditor.press('Enter')
  await expect(lastGroup).toBeInViewport()
  await expect
    .poll(() => list.evaluate(element => element.scrollTop))
    .toBe(scrollOffset)

  await search.fill('  GROUP 1199  ')
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await expect(lastGroup).toBeInViewport()
  await lastGroup.click()

  await closeEditor.click()
  await expect(search).toHaveValue('  GROUP 1199  ')
  await expect(list.getByRole('listitem')).toHaveCount(1)

  await search.fill('missing')
  await expect(
    page.getByText('一致するユーザーグループがありません')
  ).toBeVisible()
})

test('opens group links only when the user can manage the group', async ({
  page
}) => {
  const selectedGroupId = groupId(1199)
  await page.evaluate(
    id => window.virtualScrollHarness.loadGroups({ selectedGroupId: id }),
    selectedGroupId
  )

  const heading = page.getByRole('heading', { name: 'ユーザーグループを編集' })
  await expect(heading).toBeVisible()
  await expect(page.getByText('Group 1199', { exact: true })).toBeVisible()

  await page.evaluate(
    id =>
      window.virtualScrollHarness.loadGroups({
        managesAllGroups: false,
        selectedGroupId: id
      }),
    selectedGroupId
  )

  await expect(heading).toHaveCount(0)

  const list = page.getByRole('region', { name: 'グループ一覧' })
  await expect(
    list.getByRole('button', { name: 'Group 0000を編集' })
  ).toBeVisible()
  await expect(list.getByRole('listitem').first()).toHaveAttribute(
    'aria-setsize',
    '600'
  )
})

test('opens and confirms a group field with the keyboard', async ({ page }) => {
  const selectedGroupId = groupId(1199)
  const groupEndpoint = `**/api/v3/groups/${selectedGroupId}`
  await page.route(groupEndpoint, route => route.fulfill({ status: 204 }))

  await page.evaluate(
    id => window.virtualScrollHarness.loadGroups({ selectedGroupId: id }),
    selectedGroupId
  )

  const editButton = page.getByRole('button', { name: '説明を編集' })
  const input = page.getByRole('textbox', { name: '説明', exact: true })
  const confirmButton = page.getByRole('button', { name: '説明の編集を確定' })

  await editButton.press('Space')
  await expect(input).toBeFocused()

  await page.keyboard.type('Updated description')
  await page.keyboard.press('Tab')
  await expect(confirmButton).toBeFocused()

  const update = page.waitForRequest(
    request =>
      request.method() === 'PATCH' &&
      new URL(request.url()).pathname === `/api/v3/groups/${selectedGroupId}`
  )

  await page.keyboard.press('Enter')

  expect((await update).postDataJSON()).toEqual({
    description: 'Updated description'
  })

  await expect(editButton).toBeFocused()
  await expect(editButton).toHaveAccessibleDescription('Updated description')
})
