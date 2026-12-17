from datetime import UTC, datetime
from hashlib import sha256
from io import BytesIO
from uuid import uuid4

import pytest

pytest.importorskip("pyarrow")
boto3 = pytest.importorskip("boto3")

from botocore.stub import Stubber  # noqa: E402

from modules.telemetry.services.archive import S3, encode, restore  # noqa: E402


def test_s3_round_trip():
    client = boto3.client(
        "s3",
        region_name="us-east-1",
        aws_access_key_id="test",
        aws_secret_access_key="test",
    )
    store = S3(client, "test-bucket")
    wid = str(uuid4())
    data = encode(
        [
            {
                "workspace_id": wid,
                "occurred_at": datetime.now(UTC),
                "secret": "never store",
            }
        ]
    )
    digest = sha256(data).hexdigest()
    params = {"Bucket": "test-bucket", "Key": "example.parquet"}
    with Stubber(client) as stub:
        stub.add_response("put_object", {}, params | {"Body": data})
        stub.add_response("get_object", {"Body": BytesIO(data)}, params)
        stub.add_response("delete_object", {}, params)
        downloaded = store.upload(params["Key"], data)
        table = restore(downloaded, digest, 1)
        assert "secret" not in table.column_names
        assert table.column("workspace_id").to_pylist() == [wid]
        with pytest.raises(ValueError, match="shape"):
            restore(downloaded, digest, 2)
        with pytest.raises(ValueError, match="checksum"):
            restore(downloaded[:-1], digest, 1)
        store.delete(params["Key"])
        stub.assert_no_pending_responses()
