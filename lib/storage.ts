// Neon Object Storage(S3 호환) 접근 계층.
// 엔드포인트·리전·자격 증명은 `neon deploy`가 .env.local에 넣어 준 AWS_* 환경 변수에서 읽는다.
// 환경 변수가 없으면(로컬에서 DATABASE_URL 없이 개발 중일 때) 저장소를 쓰지 않고 건너뛴다.
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

// neon.ts의 `buckets`에 선언한 이름과 같아야 한다.
export const UPLOADS_BUCKET = "uploads";

export function storageEnabled(): boolean {
  return Boolean(process.env.AWS_ENDPOINT_URL_S3 && process.env.AWS_ACCESS_KEY_ID);
}

const g = globalThis as unknown as { __quizS3?: S3Client };

function client(): S3Client {
  // Neon은 path-style 주소만 지원한다.
  g.__quizS3 ??= new S3Client({ forcePathStyle: true });
  return g.__quizS3;
}

/** 가져온 단어장 원본(JSON)을 버킷에 보관하고 객체 키를 돌려준다. */
export async function putJson(key: string, value: unknown): Promise<string> {
  await client().send(
    new PutObjectCommand({
      Bucket: UPLOADS_BUCKET,
      Key: key,
      Body: JSON.stringify(value),
      ContentType: "application/json",
    }),
  );
  return key;
}

export async function getJson<T = unknown>(key: string): Promise<T | null> {
  try {
    const res = await client().send(new GetObjectCommand({ Bucket: UPLOADS_BUCKET, Key: key }));
    const text = await res.Body?.transformToString();
    return text ? (JSON.parse(text) as T) : null;
  } catch (e) {
    if ((e as { name?: string }).name === "NoSuchKey") return null;
    throw e;
  }
}
