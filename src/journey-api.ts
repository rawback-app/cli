/**
 * The CLI's journey API, over the pinned `@rawback/sdk`.
 *
 * A journey is what Rawback used to call an album. The SDK version pinned here
 * still spells it the old way (`CliAlbum*` documents, `me.album`, `albumId`),
 * and the server keeps those names as deprecated aliases. This module is the
 * only place the CLI writes them: everything above it says journey.
 *
 * When the SDK that has `services.journeys` is pinned, switch the calls in
 * this file and nothing else has to change.
 */
import {
  AlbumPermission,
  CliAddImagesToAlbumDocument,
  CliAddTagsToAlbumDocument,
  type CliAlbumArticleQuery,
  CliAlbumArticleDocument,
  CliAlbumDocument,
  type CliAlbumFieldsFragment,
  CliAlbumFieldsFragmentDoc,
  type CliAlbumImageFieldsFragment,
  CliAlbumImageFieldsFragmentDoc,
  CliAlbumSummaryDocument,
  CliAlbumsDocument,
  type CliArticleFieldsFragment,
  CliCreateAlbumDocument,
  CliDeleteAlbumDocument,
  CliRefreshAlbumDocument,
  CliRemoveImagesFromAlbumDocument,
  CliRemoveTagsFromAlbumDocument,
  type CliShareAlbumFieldsFragment,
  CliShareAlbumFieldsFragmentDoc,
  CliUpdateAlbumDocument,
  type CreateAlbumInput,
  type FragmentType,
  type GooglePhotosExportInput,
  GooglePhotosExportScope,
  type InputPagination,
  ShareResourceType,
  type UpdateAlbumInput,
  type UpsertArticleInput,
  useFragment,
} from '@rawback/sdk'

import type { RawbackClient } from './client.ts'

export const JourneyPermission = AlbumPermission
export type JourneyPermission = AlbumPermission

export type JourneyFields = CliAlbumFieldsFragment
export type JourneyImageFields = CliAlbumImageFieldsFragment
export type CreateJourneyInput = CreateAlbumInput
export type UpdateJourneyInput = UpdateAlbumInput

type JourneyRef = FragmentType<typeof CliAlbumFieldsFragmentDoc>

interface JourneyPageInfo {
  hasNextPage: boolean
  hasPreviousPage: boolean
  page: number
  pageSize: number
  totalCount: number
  totalPages: number
}

function journeyFields(value: JourneyRef): JourneyFields {
  return useFragment(CliAlbumFieldsFragmentDoc, value)
}

export interface JourneyPage {
  journeys: JourneyFields[]
  pageInfo: JourneyPageInfo
}

export async function listJourneys(
  client: RawbackClient,
  variables: { keyword?: string; pagination: InputPagination },
): Promise<JourneyPage> {
  const result = await client.graphql.query({ query: CliAlbumsDocument, variables })
  if (result.error) throw result.error
  if (!result.data) throw new Error('The journeys response did not include journey data')
  const { edges, pageInfo } = result.data.me.albums
  return { journeys: edges.map(journeyFields), pageInfo }
}

export interface JourneyDetail {
  images: JourneyImageFields[]
  journey: JourneyFields
  pageInfo: JourneyPageInfo
}

/** A journey and one page of its photos; `null` when the account has no such journey. */
export async function getJourney(
  client: RawbackClient,
  variables: { id: number; pagination: InputPagination },
): Promise<JourneyDetail | null> {
  const result = await client.graphql.query({ query: CliAlbumDocument, variables })
  if (result.error) throw result.error
  if (!result.data) throw new Error('The journey response did not include journey data')
  const value = result.data.me.album
  if (!value) return null
  return {
    journey: journeyFields(value),
    images: value.images.edges.map((image) => useFragment(CliAlbumImageFieldsFragmentDoc, image)),
    pageInfo: value.images.pageInfo,
  }
}

/** A journey without its photos; `null` when the account has no such journey. */
export async function getJourneySummary(
  client: RawbackClient,
  id: number,
): Promise<JourneyFields | null> {
  const result = await client.graphql.query({ query: CliAlbumSummaryDocument, variables: { id } })
  if (result.error) throw result.error
  if (!result.data) throw new Error('The journey response did not include journey data')
  return result.data.me.album ? journeyFields(result.data.me.album) : null
}

export async function createJourney(
  client: RawbackClient,
  input: CreateJourneyInput,
): Promise<JourneyFields> {
  const result = await client.graphql.mutate({
    mutation: CliCreateAlbumDocument,
    variables: { input },
  })
  if (result.error) throw result.error
  const value = result.data?.createAlbum
  if (!value) throw new Error('The create journey response did not include the journey')
  return journeyFields(value)
}

export async function updateJourney(
  client: RawbackClient,
  input: UpdateJourneyInput,
): Promise<JourneyFields> {
  const result = await client.graphql.mutate({
    mutation: CliUpdateAlbumDocument,
    variables: { input },
  })
  if (result.error) throw result.error
  const value = result.data?.updateAlbum
  if (!value) throw new Error('The update journey response did not include the journey')
  return journeyFields(value)
}

export async function deleteJourney(client: RawbackClient, id: number): Promise<void> {
  const result = await client.graphql.mutate({
    mutation: CliDeleteAlbumDocument,
    variables: { id },
  })
  if (result.error) throw result.error
  if (result.data?.deleteAlbum !== true) {
    throw new Error('The delete journey response did not confirm deletion')
  }
}

export async function refreshJourney(
  client: RawbackClient,
  journeyId: number,
): Promise<JourneyFields> {
  const result = await client.graphql.mutate({
    mutation: CliRefreshAlbumDocument,
    variables: { albumId: journeyId },
  })
  if (result.error) throw result.error
  const value = result.data?.refreshAlbum
  if (!value) throw new Error('The refresh journey response did not include the journey')
  return journeyFields(value)
}

export interface JourneyImagesChange {
  changedCount: number
  failedImageIds: number[]
  journey: JourneyFields
}

export async function changeJourneyImages(
  client: RawbackClient,
  operation: 'add' | 'remove',
  journeyId: number,
  imageIds: number[],
): Promise<JourneyImagesChange> {
  const variables = { albumId: journeyId, imageIds }
  let payload: { album: JourneyRef; changedCount: number; failedImageIds: number[] } | undefined
  if (operation === 'add') {
    const result = await client.graphql.mutate({
      mutation: CliAddImagesToAlbumDocument,
      variables,
    })
    if (result.error) throw result.error
    payload = result.data?.addImagesToAlbum
  } else {
    const result = await client.graphql.mutate({
      mutation: CliRemoveImagesFromAlbumDocument,
      variables,
    })
    if (result.error) throw result.error
    payload = result.data?.removeImagesFromAlbum
  }
  if (!payload) throw new Error(`The ${operation} images response did not include the journey`)
  return {
    journey: journeyFields(payload.album),
    changedCount: payload.changedCount,
    failedImageIds: payload.failedImageIds,
  }
}

export async function changeJourneyTags(
  client: RawbackClient,
  operation: 'add' | 'remove',
  journeyId: number,
  tagIds: number[],
): Promise<JourneyFields> {
  const variables = { albumId: journeyId, tagIds }
  let value: JourneyRef | undefined
  if (operation === 'add') {
    const result = await client.graphql.mutate({
      mutation: CliAddTagsToAlbumDocument,
      variables,
    })
    if (result.error) throw result.error
    value = result.data?.addTagsToAlbum
  } else {
    const result = await client.graphql.mutate({
      mutation: CliRemoveTagsFromAlbumDocument,
      variables,
    })
    if (result.error) throw result.error
    value = result.data?.removeTagsFromAlbum
  }
  if (!value) throw new Error(`The ${operation} tags response did not include the journey`)
  return journeyFields(value)
}

/** A journey as the article query returns it: its id and, when written, its article. */
export type JourneyArticle = NonNullable<CliAlbumArticleQuery['me']['album']>

/** `null` when the account has no such journey. */
export async function getJourneyArticle(
  client: RawbackClient,
  journeyId: number,
): Promise<JourneyArticle | null> {
  const result = await client.graphql.query({
    query: CliAlbumArticleDocument,
    variables: { albumId: journeyId },
  })
  if (result.error) throw result.error
  if (!result.data) throw new Error('The article response did not include article data')
  return result.data.me.album ?? null
}

/** The journey an article belongs to. */
export function articleJourney(article: CliArticleFieldsFragment): {
  id: number
  name: string
  slug: string
} {
  return article.album
}

export function upsertArticleInput(
  journeyId: number,
  fields: Omit<UpsertArticleInput, 'albumId'>,
): UpsertArticleInput {
  return { albumId: journeyId, ...fields }
}

/** The resource type a shared journey carries in the shares API. */
export const JOURNEY_SHARE_RESOURCE = ShareResourceType.Album

export type SharedJourneyFields = CliShareAlbumFieldsFragment

/** The journey on a share row, when the row is for one. */
export function sharedJourney(row: {
  album?: FragmentType<typeof CliShareAlbumFieldsFragmentDoc> | null
}): SharedJourneyFields | null {
  return row.album ? useFragment(CliShareAlbumFieldsFragmentDoc, row.album) : null
}

/** The part of a Google Photos export that selects the photos of some journeys. */
export function journeyExportSelection(
  journeyIds: number[],
): Pick<GooglePhotosExportInput, 'albumIds' | 'scope'> {
  return { scope: GooglePhotosExportScope.Albums, albumIds: journeyIds }
}
