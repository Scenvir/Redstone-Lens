// Isolated server harness. For 1.21.4 import projectile.ThrownEnderpearl
// and use the usual parity harness substitutions for mapped class names.
import com.mojang.authlib.GameProfile;
import java.io.*;
import java.util.UUID;
import net.minecraft.core.*;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.registries.Registries;
import net.minecraft.server.level.*;
import net.minecraft.world.entity.*;
import net.minecraft.world.entity.projectile.throwableitemprojectile.ThrownEnderpearl;
import net.minecraft.world.item.*;
import net.minecraft.world.level.*;
import net.minecraft.world.level.block.*;
import net.minecraft.world.phys.*;

class Experiment implements AutoCloseable {
  final ServerLevel w;
  int warm;
  boolean done;
  Experiment(ServerLevel world, String[] args) {
    w = world;
    w.setChunkForced(0,0,true);
    w.getChunk(0,0);
  }
  void row(PrintWriter out, String label, Entity b) {
    var v = b.getDeltaMovement();
    out.println(label+" "+b.getX()+" "+b.getY()+" "+b.getZ()+" "+v.x+" "+v.y+" "+v.z+" "+b.isRemoved());
  }
  void beforeTick() {
    if (++warm > 800) throw new IllegalStateException();
    if (warm < 30 || !w.areEntitiesActuallyLoadedAndTicking(new ChunkPos(0,0))) return;
    try (var out = new PrintWriter("throws.tsv")) {
      var player = new ServerPlayer(w.getServer(),w,new GameProfile(new UUID(123,456),"LensTest"),ClientInformation.createDefault());
      for (int i=0;i<8;i++) {
        player.setPose(i==2 ? Pose.CROUCHING : Pose.STANDING);
        player.setPos(4.7,200,8.7);
        player.setKnownMovement(i>=4 ? new Vec3(0.12,0.42,-0.17) : Vec3.ZERO);
        player.setOnGround(i!=5);
        float yaw = new float[]{0,-90,180,45,123.4f,-67.1f,270,0}[i];
        float pitch = new float[]{-90,-85,0,90,35.75f,-52.23f,-88,-90}[i];
        long seed = i==7 ? 4294967295L : i;
        var shot = new ThrownEnderpearl(w,player,new ItemStack(Items.ENDER_PEARL));
        shot.getRandom().setSeed(seed);
        shot.shootFromRotation(player,pitch,yaw,0,1.5f,1);
        row(out,"shot"+i,shot);
      }
      var reg = w.registryAccess().lookupOrThrow(Registries.BLOCK);
      var pos = new BlockPos(4,201,8);
      for (String face : new String[]{"wall","ceiling","floor"}) {
        var state = BlockStateParser.parseForBlock(reg,"minecraft:grindstone[face="+face+",facing=north]",false).blockState();
        var shape = state.getCollisionShape(w,pos);
        for (var axis : Direction.Axis.values()) {
          out.print(face+" "+axis);
          for (int i=0;i<16;i++) {
            var box = new AABB(0,0,0,1,1,1);
            var end = (i+0.5)/16;
            box = axis==Direction.Axis.X ? box.setMaxX(end) : axis==Direction.Axis.Y ? box.setMaxY(end) : box.setMaxZ(end);
            out.print(" "+(shape.collide(axis,box,1)+end));
          }
          out.println();
        }
      }
      w.setBlock(pos,Blocks.POWDER_SNOW.defaultBlockState(),Block.UPDATE_SKIP_ALL_SIDEEFFECTS);
      for(int k=0;k<9;k++){
        var b = EntityTypes.ENDER_PEARL.create(w,EntitySpawnReason.TRIGGERED);
        b.setPos(k==3?3.94:k==6?3.7:4.5,k==7?198.5:k==8?203.5:200.5,8.5);
        b.setDeltaMovement(0,k==1||k==7?3:k==8?-3:k==2?.32:1,0);
        if(!w.addFreshEntity(b))throw new IllegalStateException();
        b.setOldPosAndRot();
        b.tick();
        if (k==4||k==5||k==7) {b.setOldPosAndRot();b.tick();}
        row(out,"before"+k,b);
        b.move(MoverType.PISTON,k==5?new Vec3(0,.3,0):new Vec3(.3,0,0));
        row(out,"after"+k,b);
        b.discard();
      }
      done = true;
    } catch(Exception e) {throw new RuntimeException(e);}
  }
  boolean step(){return done;}
  boolean clockDuringTrial(){return false;}
  public void close(){}
}
