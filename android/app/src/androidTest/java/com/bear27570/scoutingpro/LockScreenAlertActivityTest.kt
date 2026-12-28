package com.bear27570.scoutingpro

import android.content.Intent
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.espresso.Espresso.onView
import androidx.test.espresso.action.ViewActions.click
import androidx.test.espresso.assertion.ViewAssertions.matches
import androidx.test.espresso.matcher.ViewMatchers.isDisplayed
import androidx.test.espresso.matcher.ViewMatchers.withId
import androidx.test.espresso.matcher.ViewMatchers.withText
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.bear27570.scoutingpro.keepalive.LockScreenAlertActivity
import com.bear27570.scoutingpro.keepalive.PitAlarmScheduler
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LockScreenAlertActivityTest {
    @Test
    fun displaysCriticalBatteryAlertAndDismissFinishesActivity() {
        val intent = Intent(
            ApplicationProvider.getApplicationContext(),
            LockScreenAlertActivity::class.java
        ).apply {
            putExtra(PitAlarmScheduler.EXTRA_ALARM_ID, "a1")
            putExtra(PitAlarmScheduler.EXTRA_ALARM_KIND, "BATTERY_SWAP")
            putExtra(PitAlarmScheduler.EXTRA_ALARM_TITLE, "Swap Battery Now")
            putExtra(PitAlarmScheduler.EXTRA_ALARM_BODY, "Mount BAT-02 before Q7")
            putExtra(PitAlarmScheduler.EXTRA_ALARM_SEVERITY, "critical")
            putExtra(PitAlarmScheduler.EXTRA_MATCH_BADGE, "Q7")
            putExtra(PitAlarmScheduler.EXTRA_BATTERY_ID, "BAT-02")
            putExtra(LockScreenAlertActivity.EXTRA_PLAY_SOUND, false)
        }

        ActivityScenario.launch<LockScreenAlertActivity>(intent).use { scenario ->
            onView(withId(R.id.alert_title)).check(matches(withText("Swap Battery Now")))
            onView(withId(R.id.alert_body)).check(matches(withText("Mount BAT-02 before Q7")))
            onView(withId(R.id.btn_open_pitbox)).check(matches(isDisplayed()))
            onView(withId(R.id.btn_dismiss_alert)).perform(click())
            var isFinishingOrDestroyed = scenario.state == androidx.lifecycle.Lifecycle.State.DESTROYED
            if (!isFinishingOrDestroyed) {
                try {
                    scenario.onActivity { act ->
                        isFinishingOrDestroyed = act.isFinishing || act.isDestroyed
                    }
                } catch (_: NullPointerException) {
                    // With animations disabled, Dismiss can destroy the Activity before onActivity runs.
                    isFinishingOrDestroyed = scenario.state == androidx.lifecycle.Lifecycle.State.DESTROYED
                }
            }
            org.junit.Assert.assertTrue(
                "Expected LockScreenAlertActivity to finish after Dismiss click",
                isFinishingOrDestroyed || scenario.state == androidx.lifecycle.Lifecycle.State.DESTROYED
            )
        }
    }
}
