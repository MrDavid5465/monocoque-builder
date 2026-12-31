use crate::gamepad;
use async_graphql::{Object, Result as GqlResult};

#[derive(Default)]
pub struct GamepadMutation;

#[Object]
impl GamepadMutation {
    /// Sets the DDController virtual gamepad's button state. `watchdog: true`
    /// marks this as a held press the caller will keep refreshing — see
    /// `gamepad::set_button`'s doc comment for the full stuck-input rationale.
    async fn gamepad_button(
        &self,
        button_index: u8,
        pressed: bool,
        #[graphql(default)] watchdog: bool,
    ) -> GqlResult<bool> {
        gamepad::set_button(button_index, pressed, watchdog).map_err(async_graphql::Error::new)?;
        Ok(true)
    }

    /// Sets the DDController virtual gamepad's axis value (-1.0..1.0).
    async fn gamepad_axis(&self, axis_index: u8, value: f32) -> GqlResult<bool> {
        gamepad::set_axis(axis_index, value).map_err(async_graphql::Error::new)?;
        Ok(true)
    }

    /// Waits for a pedal to be pressed and let go, and says which one it was.
    /// Takes as long as that does, up to 8 seconds.
    async fn detect_pedal_input(&self) -> GqlResult<crate::pedal_input::PedalInput> {
        tokio::task::spawn_blocking(crate::pedal_input::detect)
            .await?
            .map_err(async_graphql::Error::new)
    }

    /// Installs the `/dev/uinput` udev rule, returning "already-installed"
    /// or "installed". Not CRUD on stored data — it shells out to `pkexec`
    /// and reloads udev, the same class of exception as
    /// `applyShakerDspChannelLive` poking a live PipeWire process.
    ///
    /// Note the auth prompt is raised by whatever machine runs this backend,
    /// not by the browser that called it — a remote client can trigger the
    /// install but the person at the host has to approve it.
    async fn setup_gamepad_udev(&self) -> GqlResult<String> {
        gamepad::setup_gamepad_udev().map_err(async_graphql::Error::new)
    }
}
