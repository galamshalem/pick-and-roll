/** Side in pixels of what is sent. The server keeps its own square, of at most the same size. */
const MOST_PIXELS = 640;
const MOST_MEGABYTES = 25;

/** No `image/*`, so that an iPhone turns its own HEIC photos into JPEG. */
export const PICTURE_TYPES = 'image/jpeg,image/png,image/webp';
export const PICTURE_HINT = `A JPEG, PNG or WebP photo of up to ${MOST_MEGABYTES} MB. Its middle is used, and everybody in the league sees it.`;

/** The chosen file can't be used. The message is for the user. */
export class PictureError extends Error {
  readonly name = 'PictureError';
}

export interface SmallPicture {
  file: Blob;
  /** The same picture as an address for <img>. The page's policy allows data: and not blob:. */
  url: string;
}

/**
 * The middle square of a photo as a small JPEG. It is drawn again, the right way up, so nothing
 * hidden in the file, like the place where the photo was taken, comes along.
 */
export async function makeSmallPicture(file: Blob): Promise<SmallPicture> {
  if (file.size > MOST_MEGABYTES * 1024 * 1024) {
    throw new PictureError(`This file is larger than ${MOST_MEGABYTES} MB. Choose a smaller one.`);
  }
  let photo: ImageBitmap;
  try {
    // Turns the photo the way the camera was held.
    photo = await createImageBitmap(file);
  } catch {
    throw new PictureError("We can't read this as a picture. Choose a JPEG, PNG or WebP photo.");
  }
  try {
    return await drawSquare(photo);
  } finally {
    photo.close();
  }
}

async function drawSquare(photo: ImageBitmap): Promise<SmallPicture> {
  const { width, height } = photo;
  const middle = Math.min(width, height);
  const size = Math.min(middle, MOST_PIXELS);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) throw new PictureError("Your browser can't prepare this picture.");
  // JPEG has no transparency, and would make it black.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, size, size);
  context.imageSmoothingQuality = 'high';
  const [left, top] = [(width - middle) / 2, (height - middle) / 2];
  context.drawImage(photo, left, top, middle, middle, 0, 0, size, size);
  const small = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.9),
  );
  if (!small) throw new PictureError("Your browser can't prepare this picture.");
  return { file: small, url: canvas.toDataURL('image/jpeg', 0.9) };
}
