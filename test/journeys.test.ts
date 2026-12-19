import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  type ArticleCommandDependencies,
  extractArticleImageIds,
  runArticleDelete,
  runArticleEdit,
  runArticleList,
  runArticlePublish,
  runArticleUnpublish,
  runArticleView,
} from '../src/articles.ts'
import { writeCredentials } from '../src/credentials.ts'
import { JourneyPermission } from '../src/journey-api.ts'
import {
  createJourneyInput,
  type JourneyCommandDependencies,
  runJourneyCreate,
  runJourneyDelete,
  runJourneyEdit,
  runJourneyImageAdd,
  runJourneyImageRemove,
  runJourneyList,
  runJourneyRefresh,
  runJourneyTagAdd,
  runJourneyTagRemove,
  runJourneyView,
  updateJourneyInput,
} from '../src/journeys.ts'

// The pinned SDK still calls a journey an album on the wire, so the operation
// names, variables and response fields below are album-named. What the CLI
// says, and its JSON keys, are journey-named.
const temporaryDirectories: string[] = []

type TestDependencies = JourneyCommandDependencies & ArticleCommandDependencies

async function temporaryDependencies(
  handler: (body: Record<string, unknown>) => Response | Promise<Response>,
  overrides: Partial<TestDependencies> = {},
): Promise<TestDependencies> {
  const directory = await mkdtemp(join(tmpdir(), 'rawback-journeys-'))
  temporaryDirectories.push(directory)
  const credentialsPath = join(directory, 'credentials.json')
  await writeCredentials({ token: 'access-token', refreshToken: 'refresh-token' }, credentialsPath)
  return {
    configPath: join(directory, 'config.yml'),
    credentialsPath,
    fetch: (async (_input, init) => {
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer access-token')
      return handler(JSON.parse(String(init?.body)) as Record<string, unknown>)
    }) as typeof fetch,
    ...overrides,
  }
}

const album = {
  id: 7,
  name: 'Iceland',
  description: 'Winter trip',
  slug: 'iceland',
  permission: 'private',
  status: 'ready',
  isSecret: false,
  coverImage: null,
  imageCount: 2,
  tags: [{ id: 3, name: 'Travel', slug: 'travel', color: '#123456' }],
  dateFrom: 1_704_067_200,
  dateTo: 1_706_659_199,
  timezone: 'UTC',
  camera: { id: 4, make: 'Sony', model: 'A7' },
  lens: null,
  createdAt: 1_704_067_200,
  updatedAt: 1_704_153_600,
}

const image = {
  id: 11,
  displayName: 'Waterfall',
  filename: 'waterfall.jpg',
  url: 'https://cdn.example/waterfall.jpg',
  thumbnailUrl: null,
  status: 'completed',
  width: 1200,
  height: 800,
  blurhash: null,
  capturedAt: 1_704_067_200,
  cameraMake: 'Sony',
  cameraModel: 'A7',
  rotation: 0,
  rate: 5,
  editedImages: [],
}

const article = {
  id: 21,
  title: 'Iceland in winter',
  content: 'Hello ![Waterfall](rawback://image/11)',
  status: 'draft',
  album: { id: 7, name: 'Iceland', slug: 'iceland' },
  images: [
    {
      id: 11,
      displayName: 'Waterfall',
      filename: 'waterfall.jpg',
      url: 'https://cdn.example/waterfall.jpg',
      thumbnailUrl: null,
      width: 1200,
      height: 800,
      blurhash: null,
      rotation: 0,
      editedImages: [],
    },
  ],
  createdAt: 1_704_067_200,
  updatedAt: 1_704_153_600,
}

const pageInfo = {
  page: 1,
  pageSize: 20,
  totalCount: 1,
  totalPages: 1,
  hasNextPage: false,
  hasPreviousPage: false,
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { force: true, recursive: true })),
  )
})

describe('journey commands', () => {
  test('builds validated create and edit inputs', () => {
    expect(
      createJourneyInput({
        name: '  Iceland  ',
        permission: 'public',
        tagId: ['3,4', '3'],
        dateFrom: '2024-01-01',
        dateTo: '2024-12-31',
        timezone: 'UTC',
        cameraId: 5,
      }),
    ).toEqual({
      name: 'Iceland',
      permission: JourneyPermission.Public,
      tagIds: [3, 4],
      dateFrom: '2024-01-01',
      dateTo: '2024-12-31',
      timezone: 'UTC',
      cameraId: 5,
    })

    expect(
      updateJourneyInput({
        id: 7,
        description: '',
        clearTags: true,
        clearDateFrom: true,
        clearCamera: true,
      }),
    ).toEqual({
      id: 7,
      description: '',
      tagIds: [],
      clearDateFrom: true,
      clearCameraId: true,
    })

    expect(() => updateJourneyInput({ id: 7 })).toThrow('at least one change')
    expect(() => updateJourneyInput({ id: 7, cameraId: 3, clearCamera: true })).toThrow(
      'cannot be used together',
    )
    expect(() =>
      createJourneyInput({ name: 'x', dateFrom: '2025-01-02', dateTo: '2025-01-01' }),
    ).toThrow('must not be later')
  })

  test('lists and views journeys with stable JSON', async () => {
    const output: string[] = []
    const operations: string[] = []
    const dependencies = await temporaryDependencies(
      (body) => {
        operations.push(String(body.operationName))
        if (body.operationName === 'CliAlbums') {
          expect(body.variables).toEqual({
            keyword: 'ice',
            pagination: { page: 1, pageSize: 20 },
          })
          return Response.json({ data: { me: { albums: { edges: [album], pageInfo } } } })
        }
        expect(body.variables).toEqual({ id: 7, pagination: { page: 2, pageSize: 24 } })
        return Response.json({
          data: {
            me: {
              album: {
                ...album,
                images: { edges: [image], pageInfo: { ...pageInfo, page: 2, pageSize: 24 } },
              },
            },
          },
        })
      },
      { stdout: (message) => output.push(message) },
    )

    await runJourneyList({ json: true, page: 1, pageSize: 20, search: ' ice ' }, dependencies)
    await runJourneyView({ id: 7, json: true, page: 2, pageSize: 24 }, dependencies)

    expect(operations).toEqual(['CliAlbums', 'CliAlbum'])
    expect(JSON.parse(output[0] ?? '')).toMatchObject({
      journeys: [{ id: 7, coverImage: null, tags: [{ id: 3 }] }],
      pageInfo: { totalCount: 1 },
    })
    expect(JSON.parse(output[1] ?? '')).toMatchObject({
      journey: { id: 7, camera: { id: 4 } },
      images: [{ id: 11, rate: 5 }],
      pageInfo: { page: 2 },
    })
  })

  test('keeps the album-named JSON keys for the rawback album alias', async () => {
    const output: string[] = []
    let confirmed = true
    const dependencies = await temporaryDependencies(
      (body) => {
        if (body.operationName === 'CliAlbums') {
          return Response.json({ data: { me: { albums: { edges: [album], pageInfo } } } })
        }
        if (body.operationName === 'CliAlbumSummary') {
          return Response.json({ data: { me: { album } } })
        }
        if (body.operationName === 'CliAlbumArticle') {
          return Response.json({
            data: { me: { album: { id: 7, name: 'Iceland', slug: 'iceland', article } } },
          })
        }
        if (body.operationName === 'CliArticles') {
          return Response.json({ data: { me: { articles: { edges: [article], pageInfo } } } })
        }
        return Response.json({
          data: { me: { album: { ...album, images: { edges: [image], pageInfo } } } },
        })
      },
      {
        prompts: {
          async confirm() {
            return confirmed
          },
        },
        stdout: (message) => output.push(message),
      },
    )
    const json = { json: true, legacyJson: true }
    const page = { page: 1, pageSize: 20 }

    await runJourneyList({ ...json, ...page }, dependencies)
    await runJourneyView({ ...json, ...page, id: 7 }, dependencies)
    confirmed = false
    await runJourneyImageRemove({ ...json, journeyId: 7, imageIds: [11] }, dependencies)
    await runArticleList({ ...json, ...page }, dependencies)
    await runArticleView({ ...json, journeyId: 7 }, dependencies)
    await runArticleDelete({ ...json, journeyId: 7 }, dependencies)

    const [list, view, removal, articles, articleView, articleDelete] = output.map(
      (text) => JSON.parse(text) as Record<string, unknown>,
    )
    // Key order is part of what a script may depend on, so compare it too.
    expect(Object.keys(list ?? {})).toEqual(['albums', 'pageInfo'])
    expect(Object.keys(view ?? {})).toEqual(['album', 'images', 'pageInfo'])
    expect(removal).toEqual({ albumId: 7, imageIds: [11], removed: false })
    expect(Object.keys(removal ?? {})).toEqual(['albumId', 'imageIds', 'removed'])
    expect(articles).toMatchObject({ articles: [{ album: { id: 7, name: 'Iceland' } }] })
    expect(Object.keys(articleView ?? {})).toEqual([
      'id',
      'title',
      'content',
      'status',
      'album',
      'images',
      'createdAt',
      'updatedAt',
    ])
    expect(articleDelete).toEqual({ albumId: 7, articleId: 21, deleted: false })
    expect(output.join('\n')).not.toContain('journey')
  })

  test('creates and edits journeys with typed mutation payloads', async () => {
    const output: string[] = []
    const dependencies = await temporaryDependencies(
      (body) => {
        if (body.operationName === 'CliCreateAlbum') {
          expect(body.variables).toEqual({
            input: { name: 'New journey', permission: 'private', tagIds: [3] },
          })
          return Response.json({ data: { createAlbum: { ...album, name: 'New journey' } } })
        }
        expect(body.operationName).toBe('CliUpdateAlbum')
        expect(body.variables).toEqual({
          input: { id: 7, coverImageId: 11, clearTimezone: true },
        })
        return Response.json({ data: { updateAlbum: album } })
      },
      { stdout: (message) => output.push(message) },
    )

    await runJourneyCreate({ name: 'New journey', tagId: ['3'], json: true }, dependencies)
    await runJourneyEdit({ id: 7, coverImageId: 11, clearTimezone: true }, dependencies)

    expect(JSON.parse(output[0] ?? '')).toMatchObject({ id: 7, name: 'New journey' })
    expect(output[1]).toBe('✓ Updated journey 7 (Iceland).')
  })

  test('manages image and tag membership', async () => {
    const operations: string[] = []
    const dependencies = await temporaryDependencies(
      (body) => {
        operations.push(String(body.operationName))
        if (body.operationName === 'CliAddImagesToAlbum') {
          expect(body.variables).toEqual({ albumId: 7, imageIds: [11, 12] })
          return Response.json({
            data: { addImagesToAlbum: { album, changedCount: 2, failedImageIds: [] } },
          })
        }
        if (body.operationName === 'CliRemoveImagesFromAlbum') {
          expect(body.variables).toEqual({ albumId: 7, imageIds: [11] })
          return Response.json({
            data: { removeImagesFromAlbum: { album, changedCount: 1, failedImageIds: [] } },
          })
        }
        if (body.operationName === 'CliAddTagsToAlbum') {
          expect(body.variables).toEqual({ albumId: 7, tagIds: [3, 4] })
          return Response.json({ data: { addTagsToAlbum: album } })
        }
        expect(body.operationName).toBe('CliRemoveTagsFromAlbum')
        expect(body.variables).toEqual({ albumId: 7, tagIds: [3] })
        return Response.json({ data: { removeTagsFromAlbum: album } })
      },
      { stdout() {} },
    )

    await runJourneyImageAdd({ journeyId: 7, imageIds: ['11', '12,11'] }, dependencies)
    await runJourneyImageRemove({ journeyId: 7, imageIds: [11], force: true }, dependencies)
    await runJourneyTagAdd({ journeyId: 7, tagIds: ['3', '4', '3'] }, dependencies)
    await runJourneyTagRemove({ journeyId: 7, tagIds: [3] }, dependencies)

    expect(operations).toEqual([
      'CliAddImagesToAlbum',
      'CliRemoveImagesFromAlbum',
      'CliAddTagsToAlbum',
      'CliRemoveTagsFromAlbum',
    ])
  })

  test('reports added, already present, and failed images', async () => {
    const output: string[] = []
    const responses = [
      { album, changedCount: 2, failedImageIds: [] },
      { album, changedCount: 1, failedImageIds: [99] },
      { album, changedCount: 1, failedImageIds: [99] },
      { album, changedCount: 0, failedImageIds: [98, 99] },
    ]
    const dependencies = await temporaryDependencies(
      (body) => {
        expect(body.operationName).toBe('CliAddImagesToAlbum')
        return Response.json({ data: { addImagesToAlbum: responses.shift() } })
      },
      { stdout: (message) => output.push(message) },
    )

    await runJourneyImageAdd({ journeyId: 7, imageIds: [11, 12, 13] }, dependencies)
    expect(output).toEqual(['✓ Added 2 images to journey 7 (Iceland). 1 already in the journey.'])

    // Valid images are applied and printed before the failure is raised.
    await expect(
      runJourneyImageAdd({ journeyId: 7, imageIds: [11, 99], json: true }, dependencies),
    ).rejects.toThrow(
      '1 of 2 images could not be added to journey 7: 99. Check that these image IDs belong to your library.',
    )
    expect(JSON.parse(output[1] ?? '')).toMatchObject({
      addedCount: 1,
      failedImageIds: [99],
      id: 7,
      name: 'Iceland',
    })

    await expect(
      runJourneyImageAdd({ journeyId: 7, imageIds: [11, 99] }, dependencies),
    ).rejects.toThrow('1 of 2 images could not be added')
    expect(output[2]).toBe('✓ Added 1 image to journey 7 (Iceland).')

    // Nothing changed, so there is no success line to print.
    await expect(
      runJourneyImageAdd({ journeyId: 7, imageIds: [98, 99] }, dependencies),
    ).rejects.toThrow('2 of 2 images could not be added to journey 7: 98, 99.')
    expect(output).toHaveLength(3)
  })

  test('validates image batches before authenticating', async () => {
    let requests = 0
    const dependencies = await temporaryDependencies(
      () => {
        requests += 1
        return Response.json({ data: {} })
      },
      { stdout() {} },
    )

    await expect(runJourneyImageAdd({ journeyId: 7, imageIds: [] }, dependencies)).rejects.toThrow(
      'At least one image ID is required',
    )
    await expect(
      runJourneyImageAdd({ journeyId: 7, imageIds: [' , '] }, dependencies),
    ).rejects.toThrow('At least one image ID is required')
    await expect(
      runJourneyImageAdd({ journeyId: 7, imageIds: ['11', 'abc'] }, dependencies),
    ).rejects.toThrow('Image IDs must contain only positive integers')
    await expect(
      runJourneyImageRemove({ journeyId: 0, imageIds: [11], force: true }, dependencies),
    ).rejects.toThrow('Journey ID must be a positive integer')
    await expect(
      runJourneyImageAdd(
        { journeyId: 7, imageIds: Array.from({ length: 501 }, (_, index) => index + 1) },
        dependencies,
      ),
    ).rejects.toThrow('At most 500 image IDs can be changed per command (received 501)')
    expect(requests).toBe(0)
  })

  test('confirms a multi-image removal once', async () => {
    const output: string[] = []
    const prompts: string[] = []
    const operations: string[] = []
    let answer = false
    const dependencies = await temporaryDependencies(
      (body) => {
        operations.push(String(body.operationName))
        if (body.operationName === 'CliAlbumSummary') {
          return Response.json({ data: { me: { album } } })
        }
        expect(body.operationName).toBe('CliRemoveImagesFromAlbum')
        expect(body.variables).toEqual({ albumId: 7, imageIds: [11, 12, 13] })
        return Response.json({
          data: { removeImagesFromAlbum: { album, changedCount: 2, failedImageIds: [13] } },
        })
      },
      {
        prompts: {
          async confirm(message) {
            prompts.push(message)
            return answer
          },
        },
        stdout: (message) => output.push(message),
      },
    )

    await runJourneyImageRemove({ journeyId: 7, imageIds: [11, 12, 13], json: true }, dependencies)
    expect(JSON.parse(output[0] ?? '')).toEqual({
      journeyId: 7,
      imageIds: [11, 12, 13],
      removed: false,
    })
    expect(operations).toEqual(['CliAlbumSummary'])

    answer = true
    await expect(
      runJourneyImageRemove({ journeyId: 7, imageIds: [11, 12, 13], json: true }, dependencies),
    ).rejects.toThrow(
      '1 of 3 images could not be removed from journey 7: 13. These images are not in the journey.',
    )
    expect(JSON.parse(output[1] ?? '')).toMatchObject({
      failedImageIds: [13],
      id: 7,
      removedCount: 2,
    })
    expect(prompts).toEqual([
      'Remove 3 images from journey "Iceland" (ID 7)?',
      'Remove 3 images from journey "Iceland" (ID 7)?',
    ])
  })

  test('cancels and force-deletes journeys safely', async () => {
    const output: string[] = []
    let requests = 0
    const dependencies = await temporaryDependencies(
      (body) => {
        requests += 1
        if (body.operationName === 'CliAlbumSummary') {
          return Response.json({ data: { me: { album } } })
        }
        expect(body.operationName).toBe('CliDeleteAlbum')
        return Response.json({ data: { deleteAlbum: true } })
      },
      {
        prompts: {
          async confirm() {
            return false
          },
        },
        stdout: (message) => output.push(message),
      },
    )

    await runJourneyDelete({ id: 7, json: true }, dependencies)
    expect(JSON.parse(output[0] ?? '')).toEqual({ deleted: false, id: 7 })
    expect(requests).toBe(1)

    await runJourneyDelete({ id: 7, force: true, json: true }, dependencies)
    expect(JSON.parse(output[1] ?? '')).toEqual({ deleted: true, id: 7 })
    expect(requests).toBe(2)
  })

  test('refreshes journey collection without confirmation', async () => {
    const output: string[] = []
    const operations: string[] = []
    const dependencies = await temporaryDependencies(
      (body) => {
        operations.push(String(body.operationName))
        expect(body.operationName).toBe('CliRefreshAlbum')
        expect(body.variables).toEqual({ albumId: 7 })
        return Response.json({ data: { refreshAlbum: { ...album, status: 'collecting' } } })
      },
      { stdout: (message) => output.push(message) },
    )

    await runJourneyRefresh({ id: 7, json: true }, dependencies)
    await runJourneyRefresh({ id: 7 }, dependencies)

    expect(operations).toEqual(['CliRefreshAlbum', 'CliRefreshAlbum'])
    expect(JSON.parse(output[0] ?? '')).toMatchObject({
      id: 7,
      name: 'Iceland',
      status: 'collecting',
    })
    expect(output[1]).toContain('Refreshing journey 7 (Iceland)')
    await expect(runJourneyRefresh({ id: 0 }, dependencies)).rejects.toThrow(
      'Journey ID must be a positive integer',
    )
  })
})

describe('journey article commands', () => {
  test('extracts canonical image tokens in stable order', () => {
    expect(
      extractArticleImageIds(
        '![One](rawback://image/11) ![Two](rawback://image/9) ![Again](rawback://image/11)',
      ),
    ).toEqual([11, 9])
  })

  test('lists and views articles by journey ID', async () => {
    const output: string[] = []
    const dependencies = await temporaryDependencies(
      (body) => {
        if (body.operationName === 'CliArticles') {
          expect(body.variables).toEqual({ pagination: { page: 1, pageSize: 12 } })
          return Response.json({
            data: {
              me: { articles: { edges: [article], pageInfo: { ...pageInfo, pageSize: 12 } } },
            },
          })
        }
        expect(body.operationName).toBe('CliAlbumArticle')
        expect(body.variables).toEqual({ albumId: 7 })
        return Response.json({
          data: { me: { album: { id: 7, name: 'Iceland', slug: 'iceland', article } } },
        })
      },
      { stdout: (message) => output.push(message) },
    )

    await runArticleList({ json: true, page: 1, pageSize: 12 }, dependencies)
    await runArticleView({ journeyId: 7, contentOnly: true }, dependencies)

    expect(JSON.parse(output[0] ?? '')).toMatchObject({
      articles: [{ id: 21, journey: { id: 7 }, images: [{ id: 11 }] }],
    })
    expect(output[1]).toBe(article.content)
  })

  test('reads and edits article Markdown while deriving image IDs', async () => {
    const markdown = [
      '# Trip',
      '![Waterfall](rawback://image/11)',
      '![Beach](rawback://image/12)',
      '![Waterfall again](rawback://image/11)',
    ].join('\n')
    const output: string[] = []
    const dependencies = await temporaryDependencies(
      (body) => {
        expect(body.operationName).toBe('CliUpsertArticle')
        expect(body.variables).toEqual({
          input: {
            albumId: 7,
            title: 'Trip notes',
            content: markdown,
            imageIds: [11, 12],
          },
        })
        return Response.json({ data: { upsertArticle: article } })
      },
      {
        stdout: (message) => output.push(message),
      },
    )
    if (dependencies.credentialsPath === undefined) throw new Error('Missing test credentials path')
    const contentPath = join(dependencies.credentialsPath, '..', 'article.md')
    await Bun.write(contentPath, markdown)

    await runArticleEdit(
      { journeyId: 7, contentFile: contentPath, title: '  Trip notes  ', json: true },
      dependencies,
    )
    expect(JSON.parse(output[0] ?? '')).toMatchObject({ id: 21, content: article.content })
  })

  test('reads saved language content from detail after a summary-only edit response', async () => {
    const operations: string[] = []
    const output: string[] = []
    const version = { language: 'fr', revision: 2, title: 'Voyage', content: 'Texte', imageIds: [] }
    const dependencies = await temporaryDependencies(
      (body) => {
        operations.push(String(body.operationName))
        if (body.operationName === 'CliUpsertArticle') {
          return Response.json({
            data: { upsertArticle: { ...article, versions: [{ language: 'fr', revision: 2 }] } },
          })
        }
        return Response.json({
          data: { me: { album: { ...album, article: { ...article, versions: [version] } } } },
        })
      },
      { stdout: (message) => output.push(message) },
    )
    await runArticleEdit(
      { journeyId: 7, language: 'fr', title: 'Voyage', json: true },
      dependencies,
    )
    expect(operations).toEqual(['CliUpsertArticle', 'CliAlbumArticle'])
    expect(JSON.parse(output[0] ?? '')).toMatchObject({ title: 'Voyage', content: 'Texte' })
  })

  test('publishes and unpublishes after resolving the journey article', async () => {
    const operations: string[] = []
    const dependencies = await temporaryDependencies(
      (body) => {
        operations.push(String(body.operationName))
        if (body.operationName === 'CliAlbumArticle') {
          return Response.json({
            data: { me: { album: { id: 7, name: 'Iceland', slug: 'iceland', article } } },
          })
        }
        if (body.operationName === 'CliPublishArticle') {
          expect(body.variables).toEqual({ id: 21 })
          return Response.json({
            data: { publishArticle: { ...article, status: 'published' } },
          })
        }
        expect(body.operationName).toBe('CliUnpublishArticle')
        expect(body.variables).toEqual({ id: 21 })
        return Response.json({ data: { unpublishArticle: article } })
      },
      { stdout() {} },
    )

    await runArticlePublish({ journeyId: 7 }, dependencies)
    await runArticleUnpublish({ journeyId: 7 }, dependencies)
    expect(operations).toEqual([
      'CliAlbumArticle',
      'CliPublishArticle',
      'CliAlbumArticle',
      'CliUnpublishArticle',
    ])
  })

  test('reports missing articles and confirms deletion', async () => {
    const output: string[] = []
    let hasArticle = false
    const dependencies = await temporaryDependencies(
      (body) => {
        if (body.operationName === 'CliAlbumArticle') {
          return Response.json({
            data: {
              me: {
                album: {
                  id: 7,
                  name: 'Iceland',
                  slug: 'iceland',
                  article: hasArticle ? article : null,
                },
              },
            },
          })
        }
        expect(body.operationName).toBe('CliDeleteArticle')
        expect(body.variables).toEqual({ id: 21 })
        return Response.json({ data: { deleteArticle: true } })
      },
      {
        prompts: {
          async confirm() {
            return false
          },
        },
        stdout: (message) => output.push(message),
      },
    )

    await expect(runArticleView({ journeyId: 7 }, dependencies)).rejects.toThrow(
      'rawback journey article edit 7',
    )
    hasArticle = true
    await runArticleDelete({ journeyId: 7, json: true }, dependencies)
    expect(JSON.parse(output[0] ?? '')).toEqual({
      journeyId: 7,
      articleId: 21,
      deleted: false,
    })
    await runArticleDelete({ journeyId: 7, force: true, json: true }, dependencies)
    expect(JSON.parse(output[1] ?? '')).toEqual({
      journeyId: 7,
      articleId: 21,
      deleted: true,
    })
  })
})
