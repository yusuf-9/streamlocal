resource "cloudflare_r2_bucket" "media" {
  account_id = var.account_id
  name       = local.development ? "streamlocal-test" : "streamlocal-prod"
  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_r2_bucket_cors" "media" {
  account_id  = var.account_id
  bucket_name = cloudflare_r2_bucket.media.name
  rules = [{
    allowed = {
      origins = local.development ? [for host in local.local_hosts : "http://${host}:5173"] : ["https://${var.hostname}"]
      methods = ["GET", "PUT"]
      headers = ["Content-Type", "Cache-Control", "Range", "Authorization"]
    }
  }]
}

resource "cloudflare_r2_bucket_lifecycle" "media" {
  account_id  = var.account_id
  bucket_name = cloudflare_r2_bucket.media.name

  # Preserve R2's default multipart cleanup when replacing the bucket rule set.
  rules = [
    {
      id         = "abort-incomplete-uploads"
      enabled    = true
      conditions = { prefix = "" }
      abort_multipart_uploads_transition = {
        condition = { type = "Age", max_age = 7 * 86400 }
      }
    },
    {
      id         = "expire-room-media"
      enabled    = true
      conditions = { prefix = "rooms/" }
      delete_objects_transition = {
        condition = { type = "Age", max_age = 2 * 86400 }
      }
    }
  ]
}
