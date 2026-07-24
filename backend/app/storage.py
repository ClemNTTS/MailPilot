from datetime import timedelta
from io import BytesIO
import boto3
from botocore.client import Config
from .database import settings


def client():
    return boto3.client(
        "s3",
        endpoint_url=settings.s3_endpoint,
        aws_access_key_id=settings.s3_access_key,
        aws_secret_access_key=settings.s3_secret_key,
        config=Config(signature_version="s3v4"),
        region_name="us-east-1",
    )


def ensure_bucket():
    s3 = client()
    try:
        s3.head_bucket(Bucket=settings.s3_bucket)
    except Exception:
        s3.create_bucket(Bucket=settings.s3_bucket)


def put(key: str, data: bytes, content_type: str = "application/octet-stream"):
    ensure_bucket()
    client().upload_fileobj(
        BytesIO(data), settings.s3_bucket, key, ExtraArgs={"ContentType": content_type}
    )


def get(key: str) -> bytes:
    return client().get_object(Bucket=settings.s3_bucket, Key=key)["Body"].read()


def delete(key: str) -> None:
    if key:
        client().delete_object(Bucket=settings.s3_bucket, Key=key)


def signed_url(key: str) -> str:
    public = boto3.client(
        "s3",
        endpoint_url=settings.s3_public_endpoint,
        aws_access_key_id=settings.s3_access_key,
        aws_secret_access_key=settings.s3_secret_key,
        config=Config(signature_version="s3v4"),
        region_name="us-east-1",
    )
    return public.generate_presigned_url(
        "get_object",
        Params={"Bucket": settings.s3_bucket, "Key": key},
        ExpiresIn=int(timedelta(minutes=15).total_seconds()),
    )
