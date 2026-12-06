"""Private object storage for report exports and scheduled snapshots."""

import os
from contextlib import closing
from urllib.parse import urlsplit

from boto3 import client
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

MAX_BYTES = 20 * 1024 * 1024
STORE_ERRORS = (BotoCoreError, ClientError, OSError, ValueError)


def configured():
    return bool(os.getenv('REPORTS_S3_BUCKET'))


def storage():
    endpoint = os.environ.get('REPORTS_S3_ENDPOINT', '')
    url = urlsplit(endpoint)
    local = os.getenv('REPORTS_S3_ALLOW_HTTP') == '1' and url.hostname in {'minio', 'localhost', '127.0.0.1'}
    if not url.hostname or url.username or url.password or url.query or url.fragment:
        raise ValueError('Invalid Reports S3 endpoint')
    if url.scheme != 'https' and not (local and url.scheme == 'http'):
        raise ValueError('Reports S3 requires HTTPS')
    return client('s3', endpoint_url=endpoint, region_name='us-east-1', config=Config(
        signature_version='s3v4', s3={'addressing_style': 'path'},
        connect_timeout=3, read_timeout=10, retries={'total_max_attempts': 2},
    ))


def object_ref(export_id):
    bucket = os.getenv('REPORTS_S3_BUCKET')
    if not bucket:
        raise ValueError('Reports S3 bucket is missing')
    return {'Bucket': bucket, 'Key': f'exports/{export_id}'}


def write(export_id, data):
    storage().put_object(**object_ref(export_id), Body=data, ContentType='application/octet-stream')


def read(export_id):
    with closing(storage().get_object(**object_ref(export_id))['Body']) as body:
        return body.read(MAX_BYTES + 1)


def remove(export_id):
    storage().delete_object(**object_ref(export_id))
