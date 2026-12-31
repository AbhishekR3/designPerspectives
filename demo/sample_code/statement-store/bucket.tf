# Statement Bucket: every monthly statement as an encrypted PDF, one object per account and month.
resource "aws_s3_bucket" "statements" {
  bucket              = "bigbank-ib-statements"
  object_lock_enabled = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "statements" {
  bucket = aws_s3_bucket.statements.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = var.statements_key_arn
    }
  }
}

resource "aws_s3_bucket_public_access_block" "statements" {
  bucket                  = aws_s3_bucket.statements.id
  block_public_acls       = true
  block_public_policy     = true
  restrict_public_buckets = true
}
