# Retention Rule: a statement cannot be deleted for seven years, and is deleted after them.
resource "aws_s3_bucket_object_lock_configuration" "seven_years" {
  bucket = aws_s3_bucket.statements.id
  rule {
    default_retention {
      mode  = "COMPLIANCE"
      years = 7
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "after_seven_years" {
  bucket = aws_s3_bucket.statements.id
  rule {
    id     = "delete-after-seven-years"
    status = "Enabled"
    transition {
      days          = 90
      storage_class = "STANDARD_IA"
    }
    expiration { days = 2557 }
  }
}
