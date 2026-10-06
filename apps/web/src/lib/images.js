import imageCompression from 'browser-image-compression'

// Compress to JPEG of 1 MB or less, then hash the exact bytes that will be uploaded.
export async function prepareImage(file) {
  const blob = await imageCompression(file, { maxSizeMB: 1, maxWidthOrHeight: 2200, useWebWorker: true, fileType: 'image/jpeg' })
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
  return { blob, sha256, name: file.name, size: blob.size }
}
