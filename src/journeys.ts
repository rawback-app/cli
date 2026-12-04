import {
  createCommandClient,
  commandOutput,
  type ReadCommandDependencies,
  validatePagination,
} from './command.ts'
import { journeyListDocument, journeyViewDocument } from './features/journeys/view.ts'
import {
  changeJourneyImages,
  changeJourneyTags,
  createJourney,
  type CreateJourneyInput,
  deleteJourney,
  getJourney,
  getJourneySummary,
  type JourneyFields,
  type JourneyImageFields,
  JourneyPermission,
  listJourneys,
  refreshJourney,
  updateJourney,
  type UpdateJourneyInput,
} from './journey-api.ts'
import { journeyJsonKey, type LegacyJsonOption } from './journey-names.ts'

export interface JourneyPrompts {
  confirm(message: string): Promise<boolean>
}

export interface JourneyCommandDependencies extends ReadCommandDependencies {
  prompts?: JourneyPrompts
}

export interface JourneyListOptions extends LegacyJsonOption {
  json?: boolean
  page: number
  pageSize: number
  search?: string
}

export interface JourneyViewOptions extends LegacyJsonOption {
  id: number
  json?: boolean
  page: number
  pageSize: number
}

interface JourneyMetadataOptions {
  cameraId?: number
  dateFrom?: string
  dateTo?: string
  description?: string
  lensId?: number
  permission?: string
  tagId?: Array<string | number>
  timezone?: string
}

function journeyPermission(value: JourneyMetadataOptions['permission']): JourneyPermission {
  switch (value) {
    case 'protected':
      return JourneyPermission.Protected
    case 'public':
      return JourneyPermission.Public
    case 'private':
    case undefined:
      return JourneyPermission.Private
    default:
      throw new Error('--permission must be one of: private, protected, public')
  }
}

export interface JourneyCreateOptions extends JourneyMetadataOptions {
  json?: boolean
  name: string
}

export interface JourneyEditOptions extends JourneyMetadataOptions {
  clearCamera?: boolean
  clearDateFrom?: boolean
  clearDateTo?: boolean
  clearLens?: boolean
  clearTags?: boolean
  clearTimezone?: boolean
  coverImageId?: number
  id: number
  json?: boolean
  name?: string
}

export interface JourneyDeleteOptions {
  force?: boolean
  id: number
  json?: boolean
}

export interface JourneyRefreshOptions {
  id: number
  json?: boolean
}

export interface JourneyImageOptions extends LegacyJsonOption {
  journeyId: number
  force?: boolean
  imageIds: ReadonlyArray<string | number>
  json?: boolean
}

export interface JourneyTagOptions {
  journeyId: number
  json?: boolean
  tagIds: Array<string | number>
}

export function validatePositiveId(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${label} must be a positive integer`)
  }
  return value
}

export function parsePositiveIds(
  values: readonly (string | number)[] | undefined,
  label: string,
): number[] {
  const parsed = [
    ...new Set(
      (values ?? [])
        .flatMap((value) => String(value).split(','))
        .map((value) => value.trim())
        .filter(Boolean)
        .map(Number),
    ),
  ]
  if (parsed.some((value) => !Number.isSafeInteger(value) || value <= 0)) {
    throw new Error(`${label} must contain only positive integers`)
  }
  return parsed
}

function validateName(value: string): string {
  const name = value.trim()
  if (name.length === 0) throw new Error('Journey name is required')
  if (name.length > 100) throw new Error('Journey name must be at most 100 characters')
  return name
}

function validateDescription(value: string | undefined): string | undefined {
  if (value !== undefined && value.length > 500) {
    throw new Error('Journey description must be at most 500 characters')
  }
  return value
}

function parseDate(value: string, option: string): number {
  const trimmed = value.trim()
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed)
  if (dateOnly) {
    const parsed = Date.parse(`${trimmed}T00:00:00.000Z`)
    if (Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === trimmed) {
      return parsed
    }
  } else if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    const parsed = Date.parse(trimmed)
    if (Number.isFinite(parsed)) return parsed
  }
  throw new Error(`${option} must be a valid YYYY-MM-DD date or RFC3339 timestamp`)
}

function validateDates(dateFrom: string | undefined, dateTo: string | undefined): void {
  const from = dateFrom === undefined ? undefined : parseDate(dateFrom, '--date-from')
  const to = dateTo === undefined ? undefined : parseDate(dateTo, '--date-to')
  if (from !== undefined && to !== undefined && from > to) {
    throw new Error('--date-from must not be later than --date-to')
  }
}

function validateTimezone(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const timezone = value.trim()
  if (timezone.length === 0) throw new Error('--timezone must not be empty')
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone }).format()
  } catch {
    throw new Error('--timezone must be a valid IANA timezone name')
  }
  return timezone
}

function optionalId(value: number | undefined, label: string): number | undefined {
  return value === undefined ? undefined : validatePositiveId(value, label)
}

export function createJourneyInput(options: JourneyCreateOptions): CreateJourneyInput {
  validateDates(options.dateFrom, options.dateTo)
  const description = validateDescription(options.description)
  const timezone = validateTimezone(options.timezone)
  const tagIds = parsePositiveIds(options.tagId, '--tag-id')
  const cameraId = optionalId(options.cameraId, '--camera-id')
  const lensId = optionalId(options.lensId, '--lens-id')
  return {
    name: validateName(options.name),
    permission: journeyPermission(options.permission),
    tagIds,
    ...(description !== undefined ? { description } : {}),
    ...(options.dateFrom !== undefined ? { dateFrom: options.dateFrom.trim() } : {}),
    ...(options.dateTo !== undefined ? { dateTo: options.dateTo.trim() } : {}),
    ...(timezone !== undefined ? { timezone } : {}),
    ...(cameraId !== undefined ? { cameraId } : {}),
    ...(lensId !== undefined ? { lensId } : {}),
  }
}

function rejectSetAndClear(
  value: unknown,
  clear: boolean | undefined,
  option: string,
  clearOption: string,
): void {
  if (value !== undefined && clear) {
    throw new Error(`${option} and ${clearOption} cannot be used together`)
  }
}

export function updateJourneyInput(options: JourneyEditOptions): UpdateJourneyInput {
  const id = validatePositiveId(options.id, 'Journey ID')
  rejectSetAndClear(options.tagId, options.clearTags, '--tag-id', '--clear-tags')
  rejectSetAndClear(options.dateFrom, options.clearDateFrom, '--date-from', '--clear-date-from')
  rejectSetAndClear(options.dateTo, options.clearDateTo, '--date-to', '--clear-date-to')
  rejectSetAndClear(options.timezone, options.clearTimezone, '--timezone', '--clear-timezone')
  rejectSetAndClear(options.cameraId, options.clearCamera, '--camera-id', '--clear-camera')
  rejectSetAndClear(options.lensId, options.clearLens, '--lens-id', '--clear-lens')
  validateDates(options.dateFrom, options.dateTo)

  const description = validateDescription(options.description)
  const timezone = validateTimezone(options.timezone)
  const cameraId = optionalId(options.cameraId, '--camera-id')
  const lensId = optionalId(options.lensId, '--lens-id')
  const coverImageId = optionalId(options.coverImageId, '--cover-image-id')
  const input: UpdateJourneyInput = {
    id,
    ...(options.name !== undefined ? { name: validateName(options.name) } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(options.permission !== undefined
      ? { permission: journeyPermission(options.permission) }
      : {}),
    ...(coverImageId !== undefined ? { coverImageId } : {}),
    ...(options.tagId !== undefined ? { tagIds: parsePositiveIds(options.tagId, '--tag-id') } : {}),
    ...(options.clearTags ? { tagIds: [] } : {}),
    ...(options.dateFrom !== undefined ? { dateFrom: options.dateFrom.trim() } : {}),
    ...(options.dateTo !== undefined ? { dateTo: options.dateTo.trim() } : {}),
    ...(timezone !== undefined ? { timezone } : {}),
    ...(cameraId !== undefined ? { cameraId } : {}),
    ...(lensId !== undefined ? { lensId } : {}),
    ...(options.clearDateFrom ? { clearDateFrom: true } : {}),
    ...(options.clearDateTo ? { clearDateTo: true } : {}),
    ...(options.clearTimezone ? { clearTimezone: true } : {}),
    ...(options.clearCamera ? { clearCameraId: true } : {}),
    ...(options.clearLens ? { clearLensId: true } : {}),
  }
  if (Object.keys(input).length === 1) {
    throw new Error('rawback journey edit requires at least one change option')
  }
  return input
}

function pageInfo(page: {
  hasNextPage: boolean
  hasPreviousPage: boolean
  page: number
  pageSize: number
  totalCount: number
  totalPages: number
}) {
  return {
    page: page.page,
    pageSize: page.pageSize,
    totalCount: page.totalCount,
    totalPages: page.totalPages,
    hasNextPage: page.hasNextPage,
    hasPreviousPage: page.hasPreviousPage,
  }
}

export function serializeJourney(journey: JourneyFields) {
  return {
    id: journey.id,
    name: journey.name,
    description: journey.description,
    slug: journey.slug,
    permission: journey.permission,
    status: journey.status,
    isSecret: journey.isSecret,
    coverImage: journey.coverImage
      ? {
          id: journey.coverImage.id,
          filename: journey.coverImage.filename,
          url: journey.coverImage.url,
          thumbnailUrl: journey.coverImage.thumbnailUrl ?? null,
          rotation: journey.coverImage.rotation,
        }
      : null,
    imageCount: journey.imageCount,
    tags: journey.tags.map((tag) => ({
      id: tag.id,
      name: tag.name,
      slug: tag.slug,
      color: tag.color ?? null,
    })),
    dateFrom: journey.dateFrom ?? null,
    dateTo: journey.dateTo ?? null,
    timezone: journey.timezone ?? null,
    camera: journey.camera
      ? { id: journey.camera.id, make: journey.camera.make ?? null, model: journey.camera.model }
      : null,
    lens: journey.lens
      ? { id: journey.lens.id, make: journey.lens.make ?? null, model: journey.lens.model }
      : null,
    createdAt: journey.createdAt,
    updatedAt: journey.updatedAt,
  }
}

function serializeImage(image: JourneyImageFields) {
  return {
    id: image.id,
    displayName: image.displayName,
    filename: image.filename,
    url: image.url,
    thumbnailUrl: image.thumbnailUrl ?? null,
    status: image.status,
    width: image.width ?? null,
    height: image.height ?? null,
    blurhash: image.blurhash ?? null,
    capturedAt: image.capturedAt ?? null,
    cameraMake: image.cameraMake ?? null,
    cameraModel: image.cameraModel ?? null,
    rotation: image.rotation,
    rate: image.rate ?? null,
    editedImages: image.editedImages.map((edited) => ({
      url: edited.url,
      thumbnailUrl: edited.thumbnailUrl ?? null,
      width: edited.width,
      height: edited.height,
      blurhash: edited.blurhash ?? null,
      createdAt: edited.createdAt,
    })),
  }
}

async function journeySummary(
  id: number,
  dependencies: JourneyCommandDependencies,
): Promise<JourneyFields> {
  const journey = await getJourneySummary(await createCommandClient(dependencies), id)
  if (!journey) throw new Error(`Journey ${id} not found`)
  return journey
}

async function confirm(
  dependencies: JourneyCommandDependencies,
  message: string,
  nonInteractiveMessage: string,
): Promise<boolean> {
  if (dependencies.prompts) return dependencies.prompts.confirm(message)
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error(nonInteractiveMessage)
  const { confirm: prompt } = await import('@inquirer/prompts')
  return prompt({ default: false, message })
}

function mutationOutput(
  journey: JourneyFields,
  options: { json?: boolean },
  dependencies: JourneyCommandDependencies,
  message: string,
): void {
  const ui = commandOutput(dependencies)
  if (options.json) {
    ui.json(serializeJourney(journey))
  } else {
    ui.success(message)
  }
}

export async function runJourneyList(
  options: JourneyListOptions,
  dependencies: JourneyCommandDependencies = {},
): Promise<void> {
  validatePagination(options.page, options.pageSize)
  const search = options.search?.trim()
  const ui = commandOutput(dependencies)
  const { journeys, pageInfo: page } = await ui.withActivity(
    'Loading journeys…',
    async () =>
      listJourneys(await createCommandClient(dependencies), {
        pagination: { page: options.page, pageSize: options.pageSize },
        ...(search ? { keyword: search } : {}),
      }),
    !options.json,
  )
  const pagination = pageInfo(page)
  if (options.json) {
    ui.json({
      [journeyJsonKey(options, 'journeys')]: journeys.map(serializeJourney),
      pageInfo: pagination,
    })
    return
  }
  ui.document(journeyListDocument(journeys, pagination))
}

export async function runJourneyView(
  options: JourneyViewOptions,
  dependencies: JourneyCommandDependencies = {},
): Promise<void> {
  const id = validatePositiveId(options.id, 'Journey ID')
  validatePagination(options.page, options.pageSize)
  const ui = commandOutput(dependencies)
  const detail = await ui.withActivity(
    'Loading journey…',
    async () =>
      getJourney(await createCommandClient(dependencies), {
        id,
        pagination: { page: options.page, pageSize: options.pageSize },
      }),
    !options.json,
  )
  if (!detail) throw new Error(`Journey ${id} not found`)
  const { journey, images } = detail
  const pagination = pageInfo(detail.pageInfo)
  if (options.json) {
    ui.json({
      [journeyJsonKey(options, 'journey')]: serializeJourney(journey),
      images: images.map(serializeImage),
      pageInfo: pagination,
    })
    return
  }
  ui.document(journeyViewDocument(journey, images, pagination))
}

export async function runJourneyCreate(
  options: JourneyCreateOptions,
  dependencies: JourneyCommandDependencies = {},
): Promise<void> {
  const input = createJourneyInput(options)
  const journey = await createJourney(await createCommandClient(dependencies), input)
  mutationOutput(journey, options, dependencies, `Created journey ${journey.id} (${journey.name}).`)
}

export async function runJourneyEdit(
  options: JourneyEditOptions,
  dependencies: JourneyCommandDependencies = {},
): Promise<void> {
  const input = updateJourneyInput(options)
  const journey = await updateJourney(await createCommandClient(dependencies), input)
  mutationOutput(journey, options, dependencies, `Updated journey ${journey.id} (${journey.name}).`)
}

export async function runJourneyDelete(
  options: JourneyDeleteOptions,
  dependencies: JourneyCommandDependencies = {},
): Promise<void> {
  const id = validatePositiveId(options.id, 'Journey ID')
  if (!options.force) {
    const journey = await journeySummary(id, dependencies)
    const confirmed = await confirm(
      dependencies,
      `Delete journey "${journey.name}" (ID ${id})?`,
      'Deleting a journey requires an interactive terminal unless --force is provided.',
    )
    if (!confirmed) {
      const ui = commandOutput(dependencies)
      if (options.json) {
        ui.json({ deleted: false, id })
      } else {
        ui.info('Deletion cancelled.')
      }
      return
    }
  }
  await deleteJourney(await createCommandClient(dependencies), id)
  const ui = commandOutput(dependencies)
  if (options.json) {
    ui.json({ deleted: true, id })
  } else {
    ui.success(`Deleted journey ${id}.`)
  }
}

export async function runJourneyRefresh(
  options: JourneyRefreshOptions,
  dependencies: JourneyCommandDependencies = {},
): Promise<void> {
  const journeyId = validatePositiveId(options.id, 'Journey ID')
  const journey = await refreshJourney(await createCommandClient(dependencies), journeyId)
  mutationOutput(
    journey,
    options,
    dependencies,
    `Refreshing journey ${journey.id} (${journey.name}); collection runs in the background.`,
  )
}

// Mirrors the server's per-request cap so an oversized batch fails before any
// credentials are read or requests are sent.
const MAX_JOURNEY_IMAGES_PER_COMMAND = 500

function imageCountLabel(count: number): string {
  return `${count} image${count === 1 ? '' : 's'}`
}

async function runJourneyImages(
  operation: 'add' | 'remove',
  options: JourneyImageOptions,
  dependencies: JourneyCommandDependencies,
): Promise<void> {
  const journeyId = validatePositiveId(options.journeyId, 'Journey ID')
  const imageIds = parsePositiveIds(options.imageIds, 'Image IDs')
  if (imageIds.length === 0) throw new Error('At least one image ID is required')
  if (imageIds.length > MAX_JOURNEY_IMAGES_PER_COMMAND) {
    throw new Error(
      `At most ${MAX_JOURNEY_IMAGES_PER_COMMAND} image IDs can be changed per command (received ${imageIds.length})`,
    )
  }
  if (operation === 'remove' && !options.force) {
    const journey = await journeySummary(journeyId, dependencies)
    const [onlyImageId] = imageIds
    const target = imageIds.length === 1 ? `image ${onlyImageId}` : imageCountLabel(imageIds.length)
    const confirmed = await confirm(
      dependencies,
      `Remove ${target} from journey "${journey.name}" (ID ${journeyId})?`,
      'Removing images from a journey requires an interactive terminal unless --force is provided.',
    )
    if (!confirmed) {
      const ui = commandOutput(dependencies)
      if (options.json) {
        ui.json({ [journeyJsonKey(options, 'journeyId')]: journeyId, imageIds, removed: false })
      } else {
        ui.info('Image removal cancelled.')
      }
      return
    }
  }
  const { journey, changedCount, failedImageIds } = await changeJourneyImages(
    await createCommandClient(dependencies),
    operation,
    journeyId,
    imageIds,
  )
  const added = operation === 'add'

  const ui = commandOutput(dependencies)
  if (options.json) {
    ui.json({
      ...serializeJourney(journey),
      [added ? 'addedCount' : 'removedCount']: changedCount,
      failedImageIds,
    })
  } else if (changedCount > 0 || failedImageIds.length === 0) {
    const unchanged = imageIds.length - changedCount - failedImageIds.length
    const alreadyPresent = added && unchanged > 0 ? ` ${unchanged} already in the journey.` : ''
    ui.success(
      `${added ? 'Added' : 'Removed'} ${imageCountLabel(changedCount)} ${added ? 'to' : 'from'} journey ${journey.id} (${journey.name}).${alreadyPresent}`,
    )
  }

  // The valid images are already applied; failing afterwards keeps stdout clean
  // while still giving scripts a nonzero exit status.
  if (failedImageIds.length > 0) {
    throw new Error(
      `${failedImageIds.length} of ${imageCountLabel(imageIds.length)} could not be ${added ? 'added to' : 'removed from'} journey ${journey.id}: ${failedImageIds.join(', ')}. ${
        added
          ? 'Check that these image IDs belong to your library.'
          : 'These images are not in the journey.'
      }`,
    )
  }
}

export function runJourneyImageAdd(
  options: JourneyImageOptions,
  dependencies: JourneyCommandDependencies = {},
): Promise<void> {
  return runJourneyImages('add', options, dependencies)
}

export function runJourneyImageRemove(
  options: JourneyImageOptions,
  dependencies: JourneyCommandDependencies = {},
): Promise<void> {
  return runJourneyImages('remove', options, dependencies)
}

async function runJourneyTags(
  operation: 'add' | 'remove',
  options: JourneyTagOptions,
  dependencies: JourneyCommandDependencies,
): Promise<void> {
  const journeyId = validatePositiveId(options.journeyId, 'Journey ID')
  const tagIds = parsePositiveIds(options.tagIds, 'Tag IDs')
  if (tagIds.length === 0) throw new Error('At least one tag ID is required')
  const journey = await changeJourneyTags(
    await createCommandClient(dependencies),
    operation,
    journeyId,
    tagIds,
  )
  mutationOutput(
    journey,
    options,
    dependencies,
    `${operation === 'add' ? 'Added' : 'Removed'} ${tagIds.length} tag${tagIds.length === 1 ? '' : 's'} ${operation === 'add' ? 'to' : 'from'} journey ${journey.id} (${journey.name}).`,
  )
}

export function runJourneyTagAdd(
  options: JourneyTagOptions,
  dependencies: JourneyCommandDependencies = {},
): Promise<void> {
  return runJourneyTags('add', options, dependencies)
}

export function runJourneyTagRemove(
  options: JourneyTagOptions,
  dependencies: JourneyCommandDependencies = {},
): Promise<void> {
  return runJourneyTags('remove', options, dependencies)
}
