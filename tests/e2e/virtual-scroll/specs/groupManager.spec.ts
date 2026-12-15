import { createGroups, groupId } from '../data'
import { expect, test } from '../support'

test('virtualizes all groups and restores the list after editing', async ({
  page
}) => {
  await page.evaluate(() => window.virtualScrollHarness.loadGroups())

  const panel = page.getByTestId('panel')
  const search = page.getByPlaceholder('グループ名・ユーザーなどで検索')
  const list = page.getByRole('region', { name: 'グループ一覧' })
  const firstGroup = list.getByRole('button', { name: 'Group 0000を編集' })
  const lastGroup = list.getByRole('button', { name: 'Group 1199を編集' })
  const closeEditor = page.getByRole('button', { name: 'グループ一覧に戻る' })

  await expect(panel).toHaveAttribute('data-route-path', '/groups')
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
  await expect(panel).toHaveAttribute(
    'data-route-path',
    `/groups/${groupId(1199)}`
  )
  const editorHeading = page.getByRole('heading', {
    name: 'ユーザーグループを編集'
  })
  await expect(editorHeading).toBeFocused()
  await expect(page.getByText('Group 1199', { exact: true })).toHaveCount(1)
  await expect(list).toHaveCount(0)

  await closeEditor.press('Enter')
  await expect(panel).toHaveAttribute('data-route-path', '/groups')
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

test('focuses the search field when an edited group stops matching', async ({
  page
}) => {
  await page.evaluate(() => window.virtualScrollHarness.loadGroups())

  const search = page.getByPlaceholder('グループ名・ユーザーなどで検索')
  await search.fill('Group 1199')
  await page.getByRole('button', { name: 'Group 1199を編集' }).press('Enter')
  await expect(page.getByText('Group 1199', { exact: true })).toBeVisible()

  await page.evaluate(
    id => window.virtualScrollHarness.renameGroup(id, 'Renamed group'),
    groupId(1199)
  )

  await page.getByRole('button', { name: 'グループ一覧に戻る' }).press('Enter')

  await expect(search).toHaveValue('Group 1199')
  await expect(
    page.getByText('一致するユーザーグループがありません')
  ).toBeVisible()
  await expect(search).toBeFocused()
})

test('opens group links only when the user can manage the group', async ({
  page
}) => {
  const selectedGroupId = groupId(1199)
  await page.evaluate(
    id => window.virtualScrollHarness.loadGroups({ path: `/groups/${id}` }),
    selectedGroupId
  )

  const heading = page.getByRole('heading', { name: 'ユーザーグループを編集' })
  await expect(heading).toBeVisible()
  await expect(page.getByText('Group 1199', { exact: true })).toBeVisible()

  await page.evaluate(
    id =>
      window.virtualScrollHarness.loadGroups({
        managesAllGroups: false,
        path: `/groups/${id}`
      }),
    selectedGroupId
  )

  await expect(page.getByTestId('panel')).toHaveAttribute(
    'data-route-path',
    '/groups'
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

test('opens a new group immediately and restores the list', async ({
  page
}) => {
  const group = { ...createGroups()[0], id: 'new-group', name: 'CreatedGroup' }
  await page.route('**/api/v3/groups', async route => {
    if (route.request().method() === 'POST') {
      await route.fulfill({ status: 201, json: group })
    } else {
      await route.fallback()
    }
  })

  await page.route('**/api/v3/groups/new-group/members', route =>
    route.fulfill({ status: 204 })
  )

  await page.evaluate(() =>
    window.virtualScrollHarness.loadGroups({ managesAllGroups: false })
  )

  const panel = page.getByTestId('panel')
  const list = page.getByRole('region', { name: 'グループ一覧' })

  const scrollOffset = await list.evaluate(element => {
    element.scrollTop = 4000
    return element.scrollTop
  })
  expect(scrollOffset).toBeGreaterThan(0)

  await page.getByRole('button', { name: '新規作成' }).click()
  await page
    .getByRole('textbox', { name: 'グループ名', exact: true })
    .fill(group.name)
  await page.getByRole('button', { name: '作成', exact: true }).click()

  await expect(panel).toHaveAttribute('data-route-path', `/groups/${group.id}`)
  await expect(page.getByText(group.name, { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'グループ一覧に戻る' }).click()
  await expect(panel).toHaveAttribute('data-route-path', '/groups')
  await expect
    .poll(() => list.evaluate(element => element.scrollTop))
    .toBe(scrollOffset)
})

test('redirects the legacy group manager links', async ({ page }) => {
  const panel = page.getByTestId('panel')
  await page.evaluate(() =>
    window.virtualScrollHarness.loadGroups({ path: '/group-manager' })
  )
  await expect(panel).toHaveAttribute('data-route-path', '/groups')
  await expect(page.getByRole('region', { name: 'グループ一覧' })).toBeVisible()

  await page.evaluate(
    id =>
      window.virtualScrollHarness.loadGroups({ path: `/group-manager#${id}` }),
    groupId(1199)
  )

  await expect(panel).toHaveAttribute(
    'data-route-path',
    `/groups/${groupId(1199)}`
  )
  await expect(
    page.getByRole('heading', { name: 'ユーザーグループを編集' })
  ).toBeVisible()
})

test('opens and confirms a group field with the keyboard', async ({ page }) => {
  const selectedGroupId = groupId(1199)
  const groupEndpoint = `**/api/v3/groups/${selectedGroupId}`
  await page.route(groupEndpoint, route => route.fulfill({ status: 204 }))

  await page.evaluate(
    id => window.virtualScrollHarness.loadGroups({ path: `/groups/${id}` }),
    selectedGroupId
  )

  const editButton = page.getByRole('button', { name: '説明を編集' })
  const input = page.getByRole('textbox', { name: '説明', exact: true })
  const confirmButton = page.getByRole('button', { name: '説明の編集を確定' })

  await editButton.press('Space')
  await expect(input).toBeFocused()

  await page.keyboard.type('Updated description')
  await confirmButton.focus()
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
