"""Browser entry point."""
import os

from flask import Blueprint, current_app, render_template, url_for

bp = Blueprint("web", __name__)


@bp.app_context_processor
def _assets():
    """Cache-busted static URLs.

    The preview keeps a browser tab alive across deploys, and it happily reuses
    an old app.css/pad.js for the new page. Stamping the file's mtime into the
    query string makes every deploy a new URL, so the browser has to fetch the
    file again the moment it changes.
    """

    def asset(path):
        try:
            stamp = int(os.path.getmtime(os.path.join(current_app.static_folder, path)))
        except OSError:
            stamp = 0
        return f"{url_for('static', filename=path)}?v={stamp}"

    return {"asset": asset}


@bp.get("/")
def index():
    return render_template("index.html")
