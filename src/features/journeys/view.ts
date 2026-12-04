import type { JourneyFields, JourneyImageFields } from '../../journey-api.ts'
import { formatTimestamp, sanitizeCell } from '../../ui/format.ts'
import { cell, type UiDocument } from '../../ui/model.ts'

interface PageInfo {
  page: number
  pageSize: number
  totalCount: number
  totalPages: number
}

export function journeyListDocument(journeys: JourneyFields[], pageInfo: PageInfo): UiDocument {
  return {
    title: 'Journeys',
    blocks: [
      {
        type: 'table',
        emptyMessage: 'No journeys found.',
        columns: [
          { key: 'id', label: 'ID', required: true, priority: 1 },
          { key: 'name', label: 'Name', required: true, priority: 1, minWidth: 12 },
          { key: 'status', label: 'Status', priority: 2 },
          { key: 'permission', label: 'Permission', priority: 3 },
          { key: 'images', label: 'Images', priority: 2 },
          { key: 'tags', label: 'Tags', priority: 5, minWidth: 8 },
          { key: 'updated', label: 'Updated', priority: 4, minWidth: 10 },
        ],
        rows: journeys.map((journey) => ({
          id: journey.id,
          name: sanitizeCell(journey.name),
          status: journey.status,
          permission: journey.permission,
          images: journey.imageCount,
          tags:
            journey.tags.map((tag) => sanitizeCell(tag.name)).join(', ') ||
            cell('—', { dim: true }),
          updated: formatTimestamp(journey.updatedAt).slice(0, 10),
        })),
      },
      {
        type: 'pagination',
        page: pageInfo.page,
        pageSize: pageInfo.pageSize,
        count: journeys.length,
        totalCount: pageInfo.totalCount,
        totalPages: pageInfo.totalPages,
      },
    ],
  }
}

export function journeyViewDocument(
  journey: JourneyFields,
  images: JourneyImageFields[],
  pageInfo: PageInfo,
): UiDocument {
  const camera = journey.camera
    ? [journey.camera.make, journey.camera.model].filter(Boolean).join(' ')
    : '—'
  const lens = journey.lens
    ? [journey.lens.make, journey.lens.model].filter(Boolean).join(' ')
    : '—'

  return {
    title: journey.name,
    blocks: [
      {
        type: 'fields',
        fields: [
          { label: 'ID', value: journey.id },
          {
            label: 'Description',
            value: sanitizeCell(journey.description) || cell('—', { dim: true }),
          },
          { label: 'Slug', value: journey.slug },
          { label: 'Permission', value: journey.permission },
          { label: 'Status', value: journey.status },
          { label: 'Images', value: journey.imageCount },
          {
            label: 'Tags',
            value:
              journey.tags.map((tag) => sanitizeCell(tag.name)).join(', ') ||
              cell('—', { dim: true }),
          },
          { label: 'Date from', value: formatTimestamp(journey.dateFrom) },
          { label: 'Date to', value: formatTimestamp(journey.dateTo) },
          { label: 'Timezone', value: journey.timezone ?? cell('—', { dim: true }) },
          { label: 'Camera', value: camera },
          { label: 'Lens', value: lens },
          { label: 'Updated', value: formatTimestamp(journey.updatedAt) },
        ],
      },
      { type: 'text', text: 'Photos', bold: true },
      {
        type: 'table',
        emptyMessage: 'No photos in this journey.',
        columns: [
          { key: 'id', label: 'ID', required: true, priority: 1 },
          { key: 'name', label: 'Name', required: true, priority: 1, minWidth: 12 },
          { key: 'status', label: 'Status', priority: 2 },
          { key: 'rating', label: 'Rating', priority: 4 },
          { key: 'captured', label: 'Captured', priority: 3, minWidth: 10 },
          { key: 'dimensions', label: 'Dimensions', priority: 5 },
        ],
        rows: images.map((image) => ({
          id: image.id,
          name: sanitizeCell(image.displayName || image.filename),
          status: image.status,
          rating:
            image.rate === null || image.rate === undefined ? cell('—', { dim: true }) : image.rate,
          captured: formatTimestamp(image.capturedAt).slice(0, 10),
          dimensions:
            image.width && image.height
              ? String(image.width) + '×' + String(image.height)
              : cell('—', { dim: true }),
        })),
      },
      {
        type: 'pagination',
        page: pageInfo.page,
        pageSize: pageInfo.pageSize,
        count: images.length,
        totalCount: pageInfo.totalCount,
        totalPages: pageInfo.totalPages,
      },
    ],
  }
}
