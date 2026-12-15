use crate::DEBUG;
use actix_files::file_extension_to_mime;
use actix_web::error::ErrorInternalServerError;
use actix_web::{get, web, App, Error, HttpRequest, HttpResponse, Responder};
use include_dir::{include_dir, Dir};
use vite_actix::vite_app_factory::ViteAppFactory;

// Static directory including all files under `target/wwwroot`.
//
// This static directory is used to embed files into the binary at compile time.
// The `WWWROOT` directory will be used to serve static files such as `index.html`.
static WWWROOT: Dir = include_dir!("target/wwwroot");


/// Content type for an embedded file, from its extension.
fn mime_for(path: &std::path::Path) -> actix_web::http::header::ContentType {
	actix_web::http::header::ContentType(file_extension_to_mime(path.extension().and_then(|e| e.to_str()).unwrap_or("")))
}

// Serves files Vite copied from `public/` (like `/favicon.svg`) from the
// embedded directory, and `index.html` for every other path so the SPA's
// router can handle it.
pub async fn index(req: HttpRequest) -> color_eyre::eyre::Result<impl Responder, Error> {
	let path = req.path().trim_start_matches('/');
	if !path.is_empty()
		&& path != "index.html"
		&& !path.starts_with("api/")
		&& let Some(file) = WWWROOT.get_file(path)
	{
		return Ok(HttpResponse::Ok().content_type(mime_for(file.path())).body(file.contents()));
	}
	if let Some(file) = WWWROOT.get_file("index.html") {
		let body = file.contents();
		return Ok(HttpResponse::Ok().content_type("text/html").body(body));
	}
	Err(ErrorInternalServerError("Failed to find index.html"))
}

#[get("")]
async fn assets(file: web::Path<String>) -> impl Responder {
	if let Some(file) = WWWROOT.get_file(format!("assets/{}", file.as_str())) {
		let body = file.contents();
		return Ok(HttpResponse::Ok()
			.content_type(mime_for(file.path()))
			.body(body));
	}
	Err(actix_web::error::ErrorNotFound(format!("Failed to find {}", file)))
}

pub trait AssetsAppConfig {
	fn configure_frontend_routes(self) -> Self;
}

impl<T> AssetsAppConfig for App<T>
where
	T: actix_web::dev::ServiceFactory<
		actix_web::dev::ServiceRequest,
		Config = (),
		Error = Error,
		InitError = (),
	>,
{
	fn configure_frontend_routes(self) -> Self {
		if !DEBUG {
			self.default_service(web::route().to(index))
			    .service(web::scope("/assets/{file:.*}").service(assets))
		} else {
			self.configure_vite()
		}
	}
}
